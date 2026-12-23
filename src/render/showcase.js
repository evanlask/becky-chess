// Showcase: a tiny photo studio (its own Scene) where one piece at a time poses.
//  • portraits: transparent PNG data URLs of every piece, for the HUD (AI ladder, promotion dialog,
//    Doggy Bag, Meet the Dogs tabs). Each is rendered twice, on black and on white, and the
//    difference gives exact alpha (the main canvas itself is opaque).
//  • live: a turntable on a diner plate, drawn into a DOM rectangle of the main canvas (Meet the
//    Dogs). The DOM leaves that rectangle transparent.
// The studio mirrors the main scene's light set exactly (same light types, counts and shadow
// flags), so every material reuses the main scene's shader programs: no extra compiles.
// All drawing happens inside World.frame() (before or after the main render in the same
// callback), so nothing half-drawn is ever composited.
import * as THREE from 'three';
import { EyeSystem } from '../pieces/EyeSystem.js';
import { PieceActor } from '../pieces/PieceActor.js';
import { TEAM_OF_COLOR } from '../pieces/PieceAsset.js';

const DEG = Math.PI / 180;
const PLATE_TOP = 0.045;

function makePlate() {
  // a diner plate: flat well, gentle rise, rolled lip; ketchup-red stripe near the rim
  const pts = [
    [0, 0.0], [0.5, 0.0], [0.56, 0.012], [0.6, 0.03], [0.66, 0.05], [0.7, 0.062], [0.715, 0.058], [0.712, 0.045],
    [0.68, 0.03], [0.6, 0.012], [0.5, 0.002], [0, 0.002],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  // the top surface (what the piece stands on) is a separate flat disc so its height is exact
  const g = new THREE.Group();
  const rimGeo = new THREE.LatheGeometry(pts, 72);
  const white = new THREE.MeshStandardMaterial({ color: '#FFFBF2', roughness: 0.22 });
  const rim = new THREE.Mesh(rimGeo, white);
  rim.position.y = PLATE_TOP - 0.06;
  rim.scale.y = 1.6;
  rim.receiveShadow = true;
  const well = new THREE.Mesh(new THREE.CircleGeometry(0.56, 64), white);
  well.rotation.x = -Math.PI / 2;
  well.position.y = PLATE_TOP;
  well.receiveShadow = true;
  const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.645, 0.009, 6, 96), new THREE.MeshStandardMaterial({ color: '#D7261E', roughness: 0.3 }));
  stripe.rotation.x = -Math.PI / 2;
  stripe.position.y = PLATE_TOP + 0.022;
  stripe.receiveShadow = true;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.36, PLATE_TOP - 0.01, 48), white);
  base.position.y = (PLATE_TOP - 0.01) / 2;
  base.receiveShadow = true;
  g.add(rim, well, stripe, base);
  g.name = 'showcase_plate';
  return g;
}

export class Showcase {
  constructor(world) {
    this.world = world;
    this.renderer = world.renderer;
    const scene = new THREE.Scene();
    this.scene = scene;
    this.bg = new THREE.Color('#A9D9CF'); // kitchen-cabinet teal: the warm dogs pop against it
    scene.environment = world.scene.environment;
    scene.environmentIntensity = world.scene.environmentIntensity;
    // mirror the main light set: same types, counts and shadow flags => same shader programs
    for (const l of world.scene.children) {
      if (!l.isLight) continue;
      const c = l.clone();
      if (c.isDirectionalLight) {
        const dir = l.position.clone().sub(l.target.position).normalize();
        c.position.copy(dir).multiplyScalar(10);
        c.target.position.set(0, 0, 0);
        scene.add(c.target);
        if (c.castShadow) {
          c.shadow.mapSize.set(1024, 1024);
          Object.assign(c.shadow.camera, { left: -1.5, right: 1.5, top: 1.6, bottom: -1.6, near: 3, far: 18 });
          c.shadow.camera.updateProjectionMatrix();
          c.shadow.normalBias = (3 / 1024) * 1.5;
          c.shadow.radius = 3;
        }
      }
      scene.add(c);
    }
    this.plate = makePlate();
    scene.add(this.plate);
    this.eyes = new EyeSystem(scene, { max: 6 });
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.1, 60);
    this.actors = new Map(); // "K_w" -> PieceActor
    this.current = null;
    this.jobs = [];
    this.portraits = new Map(); // "K_w" -> data URL
    this.live = null;
    this.time = 0;
    this._box = new THREE.Box3();
    this._size = new THREE.Vector3();
    this._c2 = null;
  }

  _actor(type, color) {
    const key = `${type}_${color}`;
    let a = this.actors.get(key);
    if (!a) {
      a = new PieceActor(this.world.getAsset(type, color), this.eyes, { speed: 1 });
      a.object.visible = false;
      a.face.visible = false;
      this.scene.add(a.object);
      this.actors.set(key, a);
    }
    return a;
  }

  _only(actor) {
    for (const a of this.actors.values()) {
      const on = a === actor;
      a.object.visible = on;
      a.face.visible = on;
    }
    this.current = actor;
  }

  /** Bounding box of the actor in its current pose (skinned, so computed from the bones). */
  _bounds(actor) {
    actor.object.updateMatrixWorld(true);
    this._box.makeEmpty();
    actor.object.traverse((o) => {
      if (!o.isMesh) return;
      if (o.isSkinnedMesh) {
        o.skeleton.update();
        o.computeBoundingBox();
      }
      else if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const bb = (o.isSkinnedMesh ? o.boundingBox : o.geometry.boundingBox).clone().applyMatrix4(o.matrixWorld);
      this._box.union(bb);
    });
    return this._box;
  }

  /** Aim the camera so the box fills `fill` of the frame (aspect = w/h), from a given elevation. */
  _frame(box, aspect, { elevation = 12 * DEG, fill = 0.86, azimuth = 0 } = {}) {
    const cam = this.camera;
    cam.aspect = aspect;
    cam.clearViewOffset();
    cam.updateProjectionMatrix();
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(this._size);
    const r = 0.5 * Math.hypot(size.x, size.z);
    const halfH = 0.5 * size.y + r * Math.sin(elevation) * 0.5;
    const halfW = r;
    const tanV = Math.tan((cam.fov * DEG) / 2);
    const d = Math.max(halfH / (tanV * fill), halfW / (tanV * aspect * fill)) + r;
    cam.position.set(
      center.x + Math.sin(azimuth) * Math.cos(elevation) * d,
      center.y + Math.sin(elevation) * d,
      center.z + Math.cos(azimuth) * Math.cos(elevation) * d,
    );
    cam.lookAt(center);
    cam.updateMatrixWorld(true);
  }

  _pose(actor, yaw, dt = 0) {
    actor.yaw = actor.yawGoal = yaw;
    actor.update(dt, this.time, null);
    this.scene.updateMatrixWorld();
  }

  _settleEyes(actor) {
    const f = actor.face;
    f.look = this.camera.position.clone();
    f.nextBlink = 99;
    f.blinkT = 0;
    f.saccade.set(0, 0, 0);
    f.nextSaccade = 99;
    f.jiggleV = f.jiggleX = 0;
    f.squint = 0;
    for (let i = 0; i < 3; i++) this.eyes.update(0.5);
  }

  // ------------------------------------------------------------------ portraits
  /**
   * Queue transparent portraits for the given types and colors. Resolves with the Map
   * "K_w" -> data URL once every portrait is drawn (a few per frame, inside World.frame).
   */
  renderPortraits(types = ['K', 'Q', 'B', 'N', 'R', 'P'], colors = ['w', 'b'], size = 256) {
    const todo = [];
    for (const t of types) for (const c of colors) if (!this.portraits.has(`${t}_${c}`)) todo.push([t, c]);
    if (!todo.length) return Promise.resolve(this.portraits);
    return new Promise((resolve) => {
      let left = todo.length;
      for (const [t, c] of todo) {
        this.jobs.push(() => {
          try {
            const url = this._portrait(t, c, size);
            if (url) this.portraits.set(`${t}_${c}`, url);
          } catch (err) {
            console.warn('portrait failed', t, c, err?.message || err);
          }
          if (--left === 0) resolve(this.portraits);
        });
      }
    });
  }

  portrait(type, color) {
    return this.portraits.get(`${type}_${color}`) || null;
  }

  _portrait(type, color, size) {
    const r = this.renderer;
    const canvas = r.domElement;
    const S = Math.min(size, canvas.width, canvas.height);
    if (S < 32) return null;
    const actor = this._actor(type, color);
    this._only(actor);
    this.plate.visible = false;
    actor.place(new THREE.Vector3(0, 0, 0), 1);
    const yaw = type === 'N' ? 58 * DEG : -18 * DEG;
    this._pose(actor, yaw);
    this._frame(this._bounds(actor), 1, { elevation: 10 * DEG, fill: 0.9 });
    this._settleEyes(actor);
    this.scene.updateMatrixWorld();

    if (!this._c2) {
      const mk = () => {
        const c = document.createElement('canvas');
        return { c, x: c.getContext('2d', { willReadFrequently: true }) };
      };
      this._c2 = { b: mk(), w: mk(), out: mk() };
    }
    const { b, w, out } = this._c2;
    for (const k of [b, w, out]) {
      if (k.c.width !== S) k.c.width = k.c.height = S;
    }
    const pr = r.getPixelRatio();
    const post = this.world.post;
    const grab = (dst) => {
      dst.x.clearRect(0, 0, S, S);
      dst.x.drawImage(canvas, 0, canvas.height - S, S, S, 0, 0, S, S);
    };
    // the studio's shadow pass consumes the renderer-wide flag: hand a pending main-scene update back after
    const pending = r.shadowMap.needsUpdate;
    r.shadowMap.needsUpdate = true;
    // one render with a transparent clear (alpha = coverage), then two composites through the
    // game's tone mapping: un-premultiplied colour, and coverage as grey
    post.renderAux(this.scene, this.camera, S, S, { transparent: true });
    r.shadowMap.needsUpdate = pending;
    post.blitAux(0, 0, S / pr, S / pr, 1);
    grab(b);
    post.blitAux(0, 0, S / pr, S / pr, 2);
    grab(w);
    this.plate.visible = true;

    const C = b.x.getImageData(0, 0, S, S).data;
    const A = w.x.getImageData(0, 0, S, S).data;
    const img = out.x.createImageData(S, S);
    const O = img.data;
    for (let i = 0; i < O.length; i += 4) {
      const a = A[i];
      if (a < 1) continue;
      O[i] = C[i];
      O[i + 1] = C[i + 1];
      O[i + 2] = C[i + 2];
      O[i + 3] = a;
    }
    out.x.putImageData(img, 0, 0);
    return out.c.toDataURL('image/png');
  }

  /** Render the studio into a CSS-pixel rectangle of the canvas (x, y from the bottom-left). */
  _renderRegion(x, y, w, h, rw = w, rh = h) {
    const pr = this.renderer.getPixelRatio();
    const post = this.world.post;
    post.renderAux(this.scene, this.camera, rw * pr, rh * pr);
    post.blitAux(x, y, w, h, 0);
  }

  // ------------------------------------------------------------------ live turntable
  /** Show a live turntable inside `el` (a transparent DOM box over the canvas). */
  startLive(el, type = 'K', color = 'w') {
    this.live = { el, angle: -0.35, vel: 0, auto: 0.32, hold: false, lastInput: -10 };
    this.setPiece(type, color);
  }

  stopLive() {
    this.live = null;
    if (this.current) {
      this.current.object.visible = false;
      this.current.face.visible = false;
    }
  }

  setPiece(type, color) {
    const actor = this._actor(type, color);
    if (actor === this.current && actor.object.visible) return;
    this._only(actor);
    actor.place(new THREE.Vector3(0, PLATE_TOP, 0), 1);
    actor.face.look = null;
    actor.face.nextBlink = 0.6 + Math.random() * 1.5;
    actor.face.nextSaccade = 0.5;
    actor.popIn({ duration: 0.45 });
    if (this.live) this.live.fit = null;
  }

  /** Spin input from a drag on the stage (pixels). */
  spin(dxPixels) {
    if (!this.live) return;
    this.live.angle += dxPixels * 0.012;
    this.live.vel = dxPixels * 0.6;
    this.live.lastInput = this.time;
  }

  release(velPixelsPerSec = 0) {
    if (!this.live) return;
    this.live.vel = THREE.MathUtils.clamp(velPixelsPerSec * 0.012, -12, 12);
    this.live.lastInput = this.time;
  }

  /** A poke: hop in place with a jiggle. Returns the screen point above the head for a speech pop. */
  poke() {
    const a = this.current;
    if (!a || !this.live) return null;
    const spin = Math.random() < 0.3;
    if (!a.busy) a.hopTo(new THREE.Vector3(0, PLATE_TOP, 0), { height: 0.32, duration: 0.34, spin: spin ? Math.PI * 2 : 0 });
    a.cue(spin ? 'spin' : 'poke');
    a.face.blinkNow();
    return true;
  }

  // ------------------------------------------------------------------ per frame (called by World)
  /** Before the main render: draw a few queued portraits. */
  beforeMain() {
    // portraits cost ~10 ms each (two canvas readbacks + a PNG encode): one per frame keeps the title
    // screen's first frames from stalling (four in a frame was a 40 ms hitch)
    // with the GPU context lost a portrait would come back blank and be kept: hold the queue until restored
    if (this.jobs.length && !this.renderer.getContext().isContextLost()) this.jobs.shift()();
  }

  /** After the main render: draw the live turntable into its DOM rectangle. */
  afterMain(dt) {
    this.time += dt;
    const L = this.live;
    if (!L || !this.current) return;
    const rect = L.el.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;
    const canvasH = this.renderer.domElement.clientHeight || window.innerHeight;
    // turntable: slow auto spin, plus flick momentum from drags
    const idle = this.time - L.lastInput > 1.2;
    L.vel *= Math.exp(-dt * 2.2);
    L.angle += (L.vel + (idle ? L.auto : 0)) * dt;
    const a = this.current;
    a.yaw = a.yawGoal = L.angle;
    a.update(dt, this.time, null);
    this.plate.rotation.y = L.angle;
    this.scene.updateMatrixWorld();
    // frame once per piece from its rest bounds so the camera doesn't breathe with the pose
    if (!L.fit || L.fitAspect !== rect.width / rect.height) {
      const box = new THREE.Box3().setFromCenterAndSize(
        new THREE.Vector3(0, PLATE_TOP + (a.asset.metrics?.height ?? 1) * 0.5, 0),
        new THREE.Vector3(1.3, (a.asset.metrics?.height ?? 1) + 0.1, 1.3),
      );
      L.fit = box;
      L.fitAspect = rect.width / rect.height;
    }
    this._frame(L.fit, rect.width / rect.height, { elevation: 13 * DEG, fill: 0.94 });
    this.eyes.target.copy(this.camera.position);
    this.eyes.update(dt);
    this.scene.background = this.bg;
    this.renderer.shadowMap.needsUpdate = true;
    // Render size: the stage's rect once it has held still for two frames. While the card scales in or out
    // (a new rect every frame) keep the last settled size, or the stage's untransformed layout box, and let
    // the blit stretch it, instead of allocating a new multisampled target every frame.
    const same = L.rect && L.rect.w === rect.width && L.rect.h === rect.height;
    L.still = same ? (L.still || 0) + 1 : 0;
    L.rect = { w: rect.width, h: rect.height };
    if (L.still >= 2) this._liveSize = L.rect;
    else this._liveSize ??= { w: L.el.offsetWidth || rect.width, h: L.el.offsetHeight || rect.height };
    this._renderRegion(rect.left, canvasH - rect.bottom, rect.width, rect.height, this._liveSize.w, this._liveSize.h);
  }

  /** Client position (CSS px) of the current piece's top, for speech pops. */
  topToClient(el) {
    const a = this.current;
    if (!a || !this.live) return null;
    const rect = (el || this.live.el).getBoundingClientRect();
    const v = a.socketWorld('top', new THREE.Vector3()).project(this.camera);
    return { x: rect.left + (v.x + 1) / 2 * rect.width, y: rect.top + (1 - v.y) / 2 * rect.height };
  }
}

export { TEAM_OF_COLOR };
