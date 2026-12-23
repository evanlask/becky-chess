// CameraRig: the game camera. It orbits the board center and auto-fits the board (plus a far-rank
// King) into the #board-slot rectangle, using setViewOffset so the image is centered on the slot
// even though the canvas fills the window. Input (drag, trackpad, pinch) feeds goals; update()
// damps toward them. Scripted swings (2-player flip, recenter) ignore input while they run.
import * as THREE from 'three';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
const wrap = (a) => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;

export const CAMERA_DEFAULTS = {
  target: new THREE.Vector3(0, 0.3, 0),
  polar: 40 * DEG,
  minPolar: 12 * DEG,
  maxPolar: 70 * DEG,
  minZoom: 0.7,
  maxZoom: 1.6,
  padding: 0.04,
  wideMinZoom: 0.92, // zoom-out limit while the lens is widened (narrow slots)
  maxFov: 60, // widest lens the narrow-slot fit may use (vertical degrees); also the phone zoom-out limit
  // the kitchen's inside (kcommon.py: CEIL_Z = FLOOR_Z + 33, walls at x=+-ROOM_X, z=+-ROOM_Y). The camera
  // stays this far inside it, so a steep zoom-out never pokes through the ceiling or a wall.
  // maxR caps the camera's horizontal distance from the target: the box clamp alone lets a zoomed-out low
  // orbit reach ~28 units into the corners, inside the fridge (and grazing the pantry shelves).
  room: { ceilY: 22.6, halfX: 24.0, halfZ: 21.0, margin: 1.2, maxR: 19.5 },
  // board volume that must stay in frame (includes a King standing on a far corner)
  box: new THREE.Box3(new THREE.Vector3(-4.05, -0.42, -4.05), new THREE.Vector3(4.05, 1.78, 4.05)),
};

export class CameraRig {
  constructor(camera, opts = {}) {
    this.camera = camera;
    this.o = { ...CAMERA_DEFAULTS, ...opts };
    this.target = this.o.target.clone();
    this.az = 0; // 0 = the Mustard seat (+Z); PI = the Ketchup seat
    this.polar = this.o.polar;
    this.zoom = 1;
    this.goal = { az: 0, polar: this.o.polar, zoom: 1 };
    this.swing = null;
    this.attract = 0; // rad/s of slow automatic orbit (title screen); 0 = off
    this.slot = { x: 0, y: 0, w: 1, h: 1 };
    this.slotGoal = null; // when set, the slot glides toward it (layout changes)
    this.canvasW = 1;
    this.canvasH = 1;
    this.fitDist = 14;
    this.baseFov = camera.fov; // the lens everything was framed with; widened only when the room is too small
    this._corners = [];
    const b = this.o.box;
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) this._corners.push(new THREE.Vector3(x, y, z));
    this._v = new THREE.Vector3();
    this._dir = new THREE.Vector3();
  }

  get swinging() {
    return !!this.swing;
  }

  /**
   * Canvas size and the slot rectangle in canvas CSS pixels. animate=true glides the framing to
   * the new slot (title <-> game layout); window resizes snap.
   */
  setViewport(canvasW, canvasH, slot, { animate = false } = {}) {
    this.canvasW = Math.max(1, canvasW);
    this.canvasH = Math.max(1, canvasH);
    const next = slot && slot.w > 10 && slot.h > 10 ? { ...slot } : { x: 0, y: 0, w: this.canvasW, h: this.canvasH };
    if (animate) {
      this.slotGoal = next;
    } else {
      this.slotGoal = null;
      this.slot = next;
    }
    this.camera.aspect = this.canvasW / this.canvasH;
    this._applyOffset();
  }

  _applyOffset() {
    const cx = this.slot.x + this.slot.w / 2;
    const cy = this.slot.y + this.slot.h / 2;
    this.camera.setViewOffset(this.canvasW, this.canvasH, this.canvasW / 2 - cx, this.canvasH / 2 - cy, this.canvasW, this.canvasH);
    this.camera.updateProjectionMatrix();
  }

  /** Drag-style orbit input in pixels (positive dx = content moves right). */
  orbitByPixels(dx, dy, speed = 0.0055) {
    if (this.swing) return;
    this.goal.az -= dx * speed;
    this.goal.polar = THREE.MathUtils.clamp(this.goal.polar - dy * speed, this.o.minPolar, this.o.maxPolar);
  }

  /** Multiply zoom (>1 = closer). */
  zoomBy(f) {
    if (this.swing || !Number.isFinite(f)) return;
    this.goal.zoom = THREE.MathUtils.clamp(this.goal.zoom * f, Math.max(this.o.minZoom, this._zoomFloor || 0), this.o.maxZoom);
  }

  /** Scripted swing to an azimuth (and optionally polar/zoom). Resolves when done. */
  swingTo(az, { polar = null, zoom = null, duration = 0.8 } = {}) {
    if (this.swing) this.swing.resolve();
    this.swing = null;
    const from = { az: this.az, polar: this.polar, zoom: this.zoom };
    const to = {
      az: from.az + wrap(az - from.az),
      polar: polar ?? from.polar,
      zoom: zoom ?? from.zoom,
    };
    if (duration <= 0) {
      this.az = this.goal.az = to.az;
      this.polar = this.goal.polar = to.polar;
      this.zoom = this.goal.zoom = to.zoom;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.swing = { from, to, t: 0, dur: duration, resolve };
    });
  }

  /** Back to the default view for a seat ('w' Mustard at +Z, 'b' Ketchup at -Z). */
  recenter(seat = 'w', duration = 0.6) {
    return this.swingTo(seat === 'b' ? Math.PI : 0, { polar: this.o.polar, zoom: 1, duration });
  }

  /**
   * The resting tilt (recenter, new games). Tall phone slots look more steeply down, so the squares
   * read deeper and bigger under a finger. An untouched view follows the change.
   */
  setDefaultPolar(polar) {
    if (Math.abs(polar - this.o.polar) < 1e-6) return;
    const untouched = Math.abs(this.goal.polar - this.o.polar) < 0.02;
    this.o = { ...this.o, polar };
    if (untouched && !this.swing && !this.attract) this.goal.polar = polar;
  }

  seatAz(seat) {
    return seat === 'b' ? Math.PI : 0;
  }

  /** Distance at which the board box fits the slot (with padding) for the current angles. */
  _fit(seed = this.fitDist) {
    const cam = this.camera;
    const sx = this.slot.x + this.slot.w / 2;
    const sy = this.slot.y + this.slot.h / 2;
    const hw = (this.slot.w / 2) * (1 - this.o.padding);
    const hh = (this.slot.h / 2) * (1 - this.o.padding);
    let d = Math.max(8, seed);
    for (let i = 0; i < 5; i++) {
      this._place(d);
      cam.updateMatrixWorld(true);
      let ext = 0;
      for (const c of this._corners) {
        this._v.copy(c).project(cam);
        if (this._v.z > 1 || this._v.z < -1) { ext = 2; break; }
        const px = (this._v.x + 1) / 2 * this.canvasW;
        const py = (1 - this._v.y) / 2 * this.canvasH;
        ext = Math.max(ext, Math.abs(px - sx) / hw, Math.abs(py - sy) / hh);
      }
      d = THREE.MathUtils.clamp(d * (0.15 + 0.85 * ext), 5, 160);
    }
    return d;
  }

  _setFov(f) {
    if (Math.abs(this.camera.fov - f) < 1e-4) return;
    this.camera.fov = f;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Camera distance for this frame. Normally fit / zoom at the base field of view. When that would put
   * the camera outside the room (narrow portrait slots push the fit distance toward 60, the room allows
   * about 20-30), the camera stays at the room limit and the field of view widens instead, so the
   * whole board stays in frame and pinch-zoom keeps working (it narrows or widens the lens).
   */
  _distance() {
    const base = this.baseFov;
    this._setFov(base);
    const d0 = this._fit(this.fitDist);
    this.fitDist = d0;
    const L = this._maxDist();
    const want = d0 / this.zoom;
    if (want <= L * 0.97) {
      this._zoomFloor = 0;
      return want;
    }
    const lim = L * 0.97;
    // a phone already sees the whole board at zoom 1: zooming out only a touch further keeps the
    // wide lens from pulling the whole kitchen (and its triangles) into frame
    if (d0 > lim) this._zoomFloor = this.o.wideMinZoom;
    let tanHalf = Math.tan((base * DEG) / 2) * (want / lim);
    let d = want;
    for (let i = 0; i < 3; i++) {
      const f = Math.min(this.o.maxFov, (2 * Math.atan(tanHalf)) / DEG);
      this._setFov(f);
      this._wideSeed = this._fit(this._wideSeed ?? lim);
      d = this._wideSeed / this.zoom;
      if (d <= lim * 1.005) break;
      if (f >= this.o.maxFov) {
        // the widest lens and still too far out: that's as far as zooming out goes here
        this._zoomFloor = Math.max(this._zoomFloor || 0, Math.min(1, this.zoom * (d / lim)));
        return Math.min(d, L);
      }
      tanHalf *= d / lim;
    }
    return d;
  }

  _place(d) {
    const s = Math.sin(this.polar);
    this._dir.set(s * Math.sin(this.az), Math.cos(this.polar), s * Math.cos(this.az));
    this.camera.position.copy(this.target).addScaledVector(this._dir, d);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.target);
  }

  /**
   * Debug/screenshot pose: park the camera at `from` looking at `to` (world units), ignoring the
   * orbit and the board-slot framing. setPose(null) hands control back to the rig.
   */
  setPose(pose) {
    if (pose) {
      this._poseFov ??= this.baseFov;
      this.pose = { from: [...pose.from], to: [...pose.to], fov: pose.fov ?? this._poseFov };
      this.camera.clearViewOffset();
      this.camera.fov = this.pose.fov;
      this.camera.updateProjectionMatrix();
    } else if (this.pose) {
      this.pose = null;
      this.camera.fov = this._poseFov ?? this.baseFov;
      this._poseFov = null;
      this._applyOffset();
    }
  }

  update(dt) {
    if (this.pose) {
      const P = this.pose;
      this.camera.position.set(P.from[0], P.from[1], P.from[2]);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(P.to[0], P.to[1], P.to[2]);
      this.camera.updateMatrixWorld(true);
      return;
    }
    if (this.slotGoal) {
      const k = 1 - Math.exp(-dt / 0.14);
      let done = true;
      for (const key of ['x', 'y', 'w', 'h']) {
        this.slot[key] += (this.slotGoal[key] - this.slot[key]) * k;
        if (Math.abs(this.slotGoal[key] - this.slot[key]) > 0.5) done = false;
      }
      if (done) {
        this.slot = this.slotGoal;
        this.slotGoal = null;
      }
      this._applyOffset();
    }
    if (this.attract && !this.swing) this.goal.az += this.attract * dt;
    if (this.swing) {
      const S = this.swing;
      S.t += dt;
      const u = Math.min(1, S.t / S.dur);
      const e = ease(u);
      this.az = THREE.MathUtils.lerp(S.from.az, S.to.az, e);
      this.polar = THREE.MathUtils.lerp(S.from.polar, S.to.polar, e);
      this.zoom = THREE.MathUtils.lerp(S.from.zoom, S.to.zoom, e);
      this.goal.az = this.az;
      this.goal.polar = this.polar;
      this.goal.zoom = this.zoom;
      if (u >= 1) {
        this.swing = null;
        S.resolve();
      }
    } else {
      const k = 1 - Math.exp(-dt / 0.09);
      this.az += (this.goal.az - this.az) * k;
      this.polar += (this.goal.polar - this.polar) * k;
      this.zoom += (this.goal.zoom - this.zoom) * k;
    }
    // keep angles bounded without visible jumps
    if (Math.abs(this.az) > 50) {
      const w = wrap(this.az) - this.az;
      this.az += w;
      this.goal.az += w;
    }
    const d = Math.min(this._distance(), this._maxDist());
    this._place(d);
    this.camera.updateMatrixWorld(true);
  }

  /** Farthest the camera may sit from the target along the current direction and stay inside the room. */
  _maxDist() {
    const R = this.o.room;
    if (!R) return Infinity;
    const s = Math.sin(this.polar);
    const dir = [s * Math.sin(this.az), Math.cos(this.polar), s * Math.cos(this.az)];
    const lim = [R.halfX - R.margin, R.ceilY - R.margin, R.halfZ - R.margin];
    const t = this.target.toArray();
    let d = Infinity;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(dir[i]) < 1e-6) continue;
      const bound = i === 1 ? lim[1] : (dir[i] > 0 ? lim[i] : -lim[i]);
      d = Math.min(d, (bound - t[i]) / dir[i]);
    }
    const h = Math.hypot(dir[0], dir[2]);
    if (R.maxR && h > 1e-6) d = Math.min(d, R.maxR / h);
    return Math.max(4, d);
  }

  /** Which seat is the camera nearer to right now? */
  nearestSeat() {
    return Math.cos(this.az) >= 0 ? 'w' : 'b';
  }
}
