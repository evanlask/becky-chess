// Hot-dog rain: two InstancedMeshes (one per team variant) of the static raindog geometry.
// Cheap physics: point-mass fall onto a precomputed free landing spot, a cartoon "right itself" just
// before touchdown, two diminishing bounces with a world-up squash spring, rest, then a pop-shrink.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const CAP = 64; // per team
const D = CAP * 2;
const G = 15;
const VMAX = 9.5;

const ST_DEAD = 0, ST_WAIT = 1, ST_FALL = 2, ST_REST = 3, ST_SHRINK = 4;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _qr = new THREE.Quaternion();
const _ax = new THREE.Vector3();
const _p = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** Static, merged geometry for one team (std + coat primitives → one draw with the std material). */
function bakeGeometry(asset) {
  const root = asset.template;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const geos = [];
  let material = null;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (k === 'skinIndex' || k === 'skinWeight') g.deleteAttribute(k);
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    geos.push(g);
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!material || (material.isMeshPhysicalMaterial && !m.isMeshPhysicalMaterial)) material = m;
  });
  if (!geos.length) return null;
  const keys = Object.keys(geos[0].attributes).sort().join();
  const same = geos.filter((g) => Object.keys(g.attributes).sort().join() === keys);
  let geo = same.length > 1 ? mergeGeometries(same.map((g) => (g.index ? g : g)), false) : same[0];
  if (!geo) geo = geos[0];
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  // origin at the bottom centre, as authored; correct small drift anyway
  geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  geo.computeBoundingSphere();
  return { geo, material, height: bb.max.y - bb.min.y, length: bb.max.x - bb.min.x };
}

export function createRaindogs({ world, scene, onBounce }) {
  const meshes = [];
  let ready = false;
  let primed = 0;
  let dogH = 0.32;

  const px = new Float32Array(D), py = new Float32Array(D), pz = new Float32Array(D);
  const vx = new Float32Array(D), vy = new Float32Array(D), vz = new Float32Array(D);
  const qx = new Float32Array(D), qy = new Float32Array(D), qz = new Float32Array(D), qw = new Float32Array(D);
  const wx = new Float32Array(D), wy = new Float32Array(D), wz = new Float32Array(D);
  const yaw = new Float32Array(D), gy = new Float32Array(D), t = new Float32Array(D), delay = new Float32Array(D);
  const end = new Float32Array(D), su = new Float32Array(D), sv = new Float32Array(D), sc = new Float32Array(D);
  const st = new Uint8Array(D), team = new Uint8Array(D), bnc = new Uint8Array(D);
  let ring = 0;
  let live = 0;
  let reduced = false;
  const waiters = [];

  function init() {
    if (ready) return true;
    if (!world.assets) return false;
    let ok = true;
    ['w', 'b'].forEach((color, ti) => {
      const asset = world.getAsset('D', color);
      const baked = asset && bakeGeometry(asset);
      if (!baked) { ok = false; return; }
      dogH = baked.height;
      const mesh = new THREE.InstancedMesh(baked.geo, baked.material, CAP);
      mesh.name = `fx_raindogs_${ti ? 'ketchup' : 'mustard'}`;
      // white instance colours: the board blocks use instanceColor too, so the shadow depth program
      // (instancing + instancingColor) is shared and casting shadows adds no program
      for (let i = 0; i < CAP; i++) mesh.setColorAt(i, new THREE.Color(1, 1, 1));
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(mesh);
      meshes.push(mesh);
    });
    if (!ok) { for (const m of meshes) scene.remove(m); meshes.length = 0; return false; }
    ready = true;
    primed = 0;
    return true;
  }

  function alloc() {
    for (let k = 0; k < D; k++) {
      const i = (ring + k) % D;
      if (st[i] === ST_DEAD) { ring = (i + 1) % D; live++; return i; }
    }
    // full: recycle the oldest-started slot
    const i = ring;
    ring = (ring + 1) % D;
    return i;
  }

  /** spots: [{x, z, ground, yaw}] */
  function spawn(spots, duration) {
    if (!init()) return Promise.resolve();
    const n = spots.length;
    const spread = Math.min(2.6, 0.9 + n * 0.035);
    for (let k = 0; k < n; k++) {
      const s = spots[k];
      // keep the two variants under their per-team capacity
      const i = alloc();
      st[i] = ST_WAIT;
      team[i] = k % 2;
      px[i] = s.x; pz[i] = s.z; py[i] = 9 + Math.random() * 2.5;
      vx[i] = (Math.random() - 0.5) * 0.25; vz[i] = (Math.random() - 0.5) * 0.25;
      vy[i] = reduced ? -3.4 : -1 - Math.random() * 2;
      gy[i] = s.ground;
      yaw[i] = s.yaw;
      delay[i] = Math.random() * spread;
      t[i] = 0;
      end[i] = delay[i] * 0.5 + duration + 1.6;
      su[i] = 0; sv[i] = 0; sc[i] = 1; bnc[i] = 0;
      _qr.setFromAxisAngle(_up, s.yaw);
      if (reduced) {
        _q.copy(_qr);
        wx[i] = wy[i] = wz[i] = 0;
      } else {
        _ax.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        _q.setFromAxisAngle(_ax, Math.random() * Math.PI * 2).multiply(_qr);
        _ax.set(Math.random() - 0.5, (Math.random() - 0.5) * 0.4, Math.random() - 0.5).normalize().multiplyScalar(3 + Math.random() * 4);
        wx[i] = _ax.x; wy[i] = _ax.y; wz[i] = _ax.z;
      }
      qx[i] = _q.x; qy[i] = _q.y; qz[i] = _q.z; qw[i] = _q.w;
    }
    return new Promise((res) => waiters.push(res));
  }

  function settleAll() {
    if (live > 0) return;
    while (waiters.length) waiters.shift()();
  }

  function update(dt) {
    if (!ready) return 0;
    let alive = 0;
    const n0 = [0, 0];
    for (let i = 0; i < D; i++) {
      const s = st[i];
      if (s === ST_DEAD) continue;
      t[i] += dt;
      const ti = t[i] - delay[i];
      if (s === ST_WAIT) {
        if (ti < 0) { alive++; continue; }
        st[i] = ST_FALL;
      }
      if (st[i] === ST_FALL) {
        vy[i] = Math.max(-VMAX, vy[i] - (reduced ? 0 : G) * dt);
        px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
        const h = py[i] - gy[i];
        _q.set(qx[i], qy[i], qz[i], qw[i]);
        if (!reduced && bnc[i] === 0) {
          const w = Math.hypot(wx[i], wy[i], wz[i]);
          if (w > 1e-4) {
            _ax.set(wx[i] / w, wy[i] / w, wz[i] / w);
            _q2.setFromAxisAngle(_ax, w * dt);
            _q.premultiply(_q2);
          }
          // right itself on the way down (the cartoon "oops, land on my bun")
          if (h < 3.2) {
            _qr.setFromAxisAngle(_up, yaw[i]);
            _q.slerp(_qr, Math.min(1, dt * (h < 1.2 ? 16 : 7)));
          }
        }
        if (h <= 0 && vy[i] < 0) {
          py[i] = gy[i];
          const speed = -vy[i];
          _qr.setFromAxisAngle(_up, yaw[i]);
          _q.copy(_qr);
          if (reduced) {
            vy[i] = 0; st[i] = ST_REST;
          } else if (bnc[i] < 2 && speed > 1.2) {
            vy[i] = speed * (bnc[i] === 0 ? 0.36 : 0.28);
            vx[i] *= 0.5; vz[i] *= 0.5;
            sv[i] -= speed * (bnc[i] === 0 ? 0.55 : 0.3);
            bnc[i]++;
            onBounce(speed, px[i], gy[i], pz[i], bnc[i] === 1);
          } else {
            vy[i] = vx[i] = vz[i] = 0;
            st[i] = ST_REST;
          }
        }
        qx[i] = _q.x; qy[i] = _q.y; qz[i] = _q.z; qw[i] = _q.w;
      }
      if (st[i] === ST_REST && t[i] >= end[i]) st[i] = ST_SHRINK;
      if (st[i] === ST_SHRINK) {
        const u = (t[i] - end[i]) / 0.32;
        if (u >= 1) { st[i] = ST_DEAD; live--; continue; }
        sc[i] = u < 0.25 ? 1 + 0.5 * u : 1.125 * (1 - (u - 0.25) / 0.75) ** 2;
      }
      // squash spring (world up, pivot at the bottom)
      const k = 320, c = 15;
      sv[i] += (-k * su[i] - c * sv[i]) * dt;
      su[i] += sv[i] * dt;
      if (su[i] < -0.45) su[i] = -0.45;
      alive++;
      const tm = team[i];
      if (n0[tm] >= CAP) continue;
      const sy = (1 + su[i]) * sc[i];
      const sxz = (1 - su[i] * 0.55) * sc[i];
      _q.set(qx[i], qy[i], qz[i], qw[i]);
      _m.makeRotationFromQuaternion(_q);
      const e = _m.elements;
      // M = T · S_world · R  (scale the rows of R)
      e[0] *= sxz; e[4] *= sxz; e[8] *= sxz;
      e[1] *= sy; e[5] *= sy; e[9] *= sy;
      e[2] *= sxz; e[6] *= sxz; e[10] *= sxz;
      e[12] = px[i]; e[13] = py[i]; e[14] = pz[i];
      const arr = meshes[tm].instanceMatrix.array;
      const o = n0[tm] * 16;
      for (let j = 0; j < 16; j++) arr[o + j] = e[j];
      n0[tm]++;
    }
    let draws = 0;
    for (let tm = 0; tm < meshes.length; tm++) {
      const m = meshes[tm];
      m.count = n0[tm];
      if (n0[tm]) {
        m.instanceMatrix.clearUpdateRanges();
        m.instanceMatrix.addUpdateRange(0, n0[tm] * 16);
        m.instanceMatrix.needsUpdate = true;
        draws++;
      }
      // stay visible (empty) for the first frames so the program + shadow depth program compile at load
      m.visible = n0[tm] > 0 || primed < 12;
    }
    primed++;
    if (live <= 0) { live = 0; settleAll(); }
    return draws;
  }

  function clear() {
    st.fill(ST_DEAD);
    live = 0;
    for (const m of meshes) m.count = 0;
    settleAll();
  }

  return {
    init,
    spawn,
    update,
    clear,
    get ready() { return ready; },
    get count() { return live; },
    get height() { return dogH; },
    get active() { return live > 0; },
    setReduced(on) { reduced = !!on; },
    meshes,
    capacity: D,
  };
}
