// window.beckyChess: debug + E2E hooks (installed only with ?debug, which also shows the panel).
import * as THREE from 'three';
import { pickShape, configurePickShapes } from '../render/pickShapes.js';

export function installDebugHook({ controller, world, engine, status, settings, hud, audio, frameTimes, screens = null, showcase = null, fx = null, eggs = null }) {
  const median = (arr, q = 0.5) => (arr.length ? +[...arr].sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(arr.length * q))].toFixed(2) : null);
  const api = {
    status: () => JSON.parse(JSON.stringify(status)),
    workerStatus: () => status.worker,
    renderInfo: () => ({ ...world.renderInfo(), cpuMs: median(frameTimes), cpuP95: median(frameTimes, 0.95) }),
    getState: () => controller.snapshot(),
    waitIdle: (ms) => controller.waitIdle(ms),
    newGame: (opts = {}) => controller.newGame(opts).then(() => controller.waitIdle()),
    loadFEN: (fen, opts = {}) => controller.newGame({ fen, animate: false, ...opts }).then(() => controller.waitIdle()),
    /** Play a UCI move for the side to move (human turn only). Resolves with the SAN once animated. */
    move: async (uci) => {
      const mi = await controller.commitMove(uci.slice(0, 2), uci.slice(2, 4), uci[4] || null);
      return mi ? mi.san : null;
    },
    tap: (sq) => controller.tapAt({ pieceSq: sq, planeSq: sq }),
    undo: () => controller.undo(),
    hint: () => controller.hint(),
    flip: () => controller.flip(),
    promo: (p) => {
      const b = document.querySelector(p ? `[data-promo="${p}"]` : '.dialog.promo .link-btn');
      if (b) b.click();
      return !!b;
    },
    dialog: () => hud.dialogOpen(),
    clickDialog: (text) => {
      const b = [...document.querySelectorAll('.dialog button')].find((x) => x.textContent.trim() === text);
      if (b) b.click();
      return !!b;
    },
    squareToClient: (sq) => world.squareToClient(sq),
    pieceToClient: (sq) => world.pieceToClient(sq),
    pick: (x, y) => world.pick(x, y),
    /** What a click at (x, y) would act on right now (silhouette hits filtered by the game state). */
    resolvePick: (x, y) => { const r = controller.resolvePick(world.pick(x, y)); return { pieceSq: r.pieceSq, planeSq: r.planeSq, hits: (r.hits || []).map((h) => h.sq) }; },
    pickShapeMs: () => world.pickShapeMs ?? null,
    /** Screenshot camera: lookAt([x,y,z] from, [x,y,z] to, fov?) parks the camera; lookAt(null) releases it.
     * Without `to` it looks where the rig does (the board's centre). */
    lookAt(from, to, fov, focusR = 1.6) {
      to ??= world.rig.target.toArray();
      // depth of field: keep a box around the subject sharp while the camera is parked
      const post = world.post;
      if (from && post?.focusBox) {
        api._focusBox0 ??= post.focusBox.clone();
        post.focusBox.setFromCenterAndSize(new THREE.Vector3(...to), new THREE.Vector3(focusR * 2, focusR * 2, focusR * 2));
      } else if (!from && api._focusBox0) {
        post.focusBox.copy(api._focusBox0);
        api._focusBox0 = null;
      }
      world.rig.setPose(from ? { from, to, fov } : null);
      return true;
    },
    /** World-space centre and size of the first scene node whose name contains `part` (e.g. 'teapot'). */
    findNode(part) {
      let hit = null;
      world.scene.traverse((o) => { if (!hit && o.name && o.name.toLowerCase().includes(String(part).toLowerCase())) hit = o; });
      if (!hit) return null;
      const box = new THREE.Box3().setFromObject(hit);
      const c = box.getCenter(new THREE.Vector3());
      const sz = box.getSize(new THREE.Vector3());
      return { name: hit.name, center: [c.x, c.y, c.z].map((v) => +v.toFixed(3)), size: [sz.x, sz.y, sz.z].map((v) => +v.toFixed(3)) };
    },
    /** Hide (true) or show (false) the HUD, screens and debug panel for clean screenshots. */
    cleanShot(on = true) {
      for (const el of [document.getElementById('ui'), document.querySelector('.debug-panel')]) if (el) el.style.visibility = on ? 'hidden' : '';
      return true;
    },
    /** Names of scene nodes containing `part` (to find props). */
    nodeNames(part = '') {
      const out = [];
      world.scene.traverse((o) => { if (o.name && o.name.toLowerCase().includes(String(part).toLowerCase())) out.push(o.name); });
      return out.slice(0, 200);
    },
    /** Rebuild every silhouette with other options ({ bandH, pct, pad }); returns the options in force. */
    tunePickShapes: (opts) => configurePickShapes(opts),
    /** An actor's silhouette bands (model frame), for tests. */
    pickBands: (a) => (a?.asset?.template ? pickShape(a.asset).bands.map((B) => ({ ...B, vx: [...B.vx], vz: [...B.vz] })) : []),
    /** Draw every piece's click silhouette (the stacked star outlines from pickShapes.js). */
    showPickShapes(on = true) {
      const mat = (api._pickMat ??= new THREE.LineBasicMaterial({ color: 0xff00ff, depthTest: false, transparent: true, opacity: 0.85 }));
      for (const a of world.allActors()) {
        if (a._pickViz) { a.object.remove(a._pickViz); a._pickViz.geometry.dispose(); a._pickViz = null; }
        if (!on || !a.asset.template) continue;
        const pts = [];
        for (const B of pickShape(a.asset).bands) {
          const n = B.vx.length;
          for (let k = 0; k < n; k++) {
            const k2 = (k + 1) % n;
            for (const y of [B.y0, B.y1]) pts.push(new THREE.Vector3(B.vx[k], y, B.vz[k]), new THREE.Vector3(B.vx[k2], y, B.vz[k2]));
            if (k % 4 === 0) pts.push(new THREE.Vector3(B.vx[k], B.y0, B.vz[k]), new THREE.Vector3(B.vx[k], B.y1, B.vz[k]));
          }
        }
        const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat);
        l.renderOrder = 99;
        l.frustumCulled = false;
        a.object.add(l);
        a._pickViz = l;
      }
      return true;
    },
    /** Ground truth for tests: the nearest piece whose actual (skinned) mesh is under (x, y). Slow. */
    meshPick(x, y) {
      const ray = world._ray(x, y);
      const rc = (api._rc ??= new THREE.Raycaster());
      rc.ray.copy(ray);
      let best = null;
      for (const [sq, a] of world.actors) {
        if (a.dragging || !a.object.visible) continue;
        a.object.updateMatrixWorld(true);
        for (const m of a.meshes) {
          const hit = rc.intersectObject(m, false)[0];
          if (hit && (!best || hit.distance < best.t)) best = { sq, t: hit.distance };
        }
      }
      return best;
    },
    slotRect: () => {
      const r = hud.slot.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    },
    /** Every square center projected to client px, for framing checks. */
    allSquares: () => {
      const out = {};
      for (const f of 'abcdefgh') for (let r = 1; r <= 8; r++) out[f + r] = world.squareToClient(f + r);
      return out;
    },
    camera: (x, y, z, tx = 0, ty = 0.3, tz = 0) => {
      // freeze the rig at an explicit pose (look-dev); recenter() restores it
      world.rig.target.set(tx, ty, tz);
      const d = new THREE.Vector3(x - tx, y - ty, z - tz);
      world.rig.az = world.rig.goal.az = Math.atan2(d.x, d.z);
      world.rig.polar = world.rig.goal.polar = Math.acos(d.y / d.length());
      world.rig.zoom = world.rig.goal.zoom = world.rig.fitDist / d.length();
    },
    /** Client points of the tallest thing that must stay in frame: a King's crown on each far-rank square (and both Kings). */
    farTops: () => {
      const far = world.rig.nearestSeat() === 'w' ? '8' : '1';
      const out = [];
      const v = new THREE.Vector3();
      const crown = world.rig.o.box.max.y;
      for (const f of 'abcdefgh') {
        world.squarePos(f + far, v);
        out.push({ sq: f + far, ...world.projectToClient(v.setY(crown)) });
      }
      for (const [sq, a] of world.actors) {
        if (a.type !== 'K') continue;
        const b = new THREE.Box3().setFromObject(a.object);
        v.set((b.min.x + b.max.x) / 2, b.max.y, (b.min.z + b.max.z) / 2);
        out.push({ sq: 'K' + sq, ...world.projectToClient(v) });
      }
      return out;
    },
    /** Drop (true) or restore (false) the WebGL context, for the "Relighting the grill" screen. */
    loseContext(on = true) {
      // the same extension object must restore it (getExtension returns null while the context is lost)
      const ext = (api._loseExt ??= world.renderer.getContext().getExtension('WEBGL_lose_context'));
      if (!ext) return false;
      if (on) ext.loseContext(); else ext.restoreContext();
      return true;
    },
    /** Tweak camera rig options at runtime (tests, tuning): rigOpts({ maxFov: 60 }). */
    rigOpts: (o = {}) => { Object.assign(world.rig.o, o); return { maxFov: world.rig.o.maxFov, polar: world.rig.o.polar, minZoom: world.rig.o.minZoom }; },
    rig: () => ({ az: world.rig.az, polar: world.rig.polar, zoom: world.rig.zoom, fit: world.rig.fitDist, fov: +world.camera.fov.toFixed(2), dist: +world.camera.position.distanceTo(world.rig.target).toFixed(2) }),
    bones: (sq = 'e1') => {
      const a = world.actors.get(sq);
      return a ? Object.fromEntries(Object.entries(a.bones).map(([k, b]) => [k, b.userData.rest.q.toArray().map((v) => +v.toFixed(3))])) : null;
    },
    actors: () => [...world.actors].map(([sq, a]) => `${sq}:${a.color}${a.type}${a.asset.standin ? '*' : ''}`).join(' '),
    bag: () => ({ w: world.bagged.w.map((a) => a.type).join(''), b: world.bagged.b.map((a) => a.type).join('') }),
    search: (opts = {}) => engine.search({ startFen: opts.fen, moves: opts.moves || [], level: opts.level ?? 3, ...opts }),
    settings: { get: (k) => settings.get(k), set: (k, v) => settings.set(k, v) },
    audioLog: () => (audio?.log ? [...audio.log] : []),
    // screens: title / menu / cards
    screen: () => screens?.top() ?? null,
    titlePhase: () => screens?.titlePhase() ?? null,
    openScreen: (name, ...args) => {
      const fn = { menu: 'openMenu', setup: 'openSetup', meet: 'openMeet', rules: 'openRules', settings: 'openSettings' }[name];
      if (fn) screens?.[fn](...args);
      return screens?.top() ?? null;
    },
    back: () => screens?.back(),
    portraits: () => (showcase ? [...showcase.portraits.keys()] : []),
    /** Client rect of the first element matching a selector (E2E clicks on DOM). */
    rectOf: (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    },
  };
  // live objects for look-dev and the FX / idle test pages (debug only, not part of the E2E contract)
  api.world = world;
  api.fx = fx;
  api.eggs = eggs;
  api.showcase = showcase;
  api.controller = controller;
  window.beckyChess = api;
  return api;
}
