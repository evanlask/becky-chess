// Trailer director: runs inside the capture page after the game is ready (needs window.beckyChess,
// window.__V from vclock.js and window.__MG from mograph.js).
//   __TR.init()                 hook audio, hide the debug panel, trailer-friendly settings
//   __TR.run(js, maxFrames)     run an async setup snippet while stepping virtual time until it settles
//   __TR.shot(spec)             camera + timed events for the next shot
//   __TR.frame(localT, globalT) fire due events, park the camera, draw motion graphics, step 1/60 s
(() => {
  if (window.__TR) return;
  const B = window.beckyChess;
  const W = B.world;
  const fn = (src) => (typeof src === 'function' ? src : new Function('B', 'TR', 'W', `return (async () => { ${src} })();`));
  const smooth = (u) => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };
  const smoother = (u) => { u = Math.max(0, Math.min(1, u)); return u * u * u * (u * (u * 6 - 15) + 10); };
  const lerp = (a, b, u) => a + (b - a) * u;
  const lerp3 = (a, b, u) => [0, 1, 2].map((i) => lerp(a[i], b[i], u));
  const sq = (s, y = 0) => { const p = W.squarePos(s); return [p.x, y, p.z]; };

  const TR = window.__TR = {
    cues: [],
    recording: false,
    gNow: 0,
    vAt: 0,
    spec: null,
    fired: new Set(),
    errors: [],
    sq,
    /** Screen position (CSS px) of a world point through the game camera, or null when behind it. */
    project(p) {
      const v = W.camera.position.clone().set(p[0], p[1], p[2]).project(W.camera);
      if (v.z > 1) return null;
      return { x: (v.x + 1) / 2 * window.innerWidth, y: (1 - v.y) / 2 * window.innerHeight };
    },
    init() {
      const style = document.createElement('style');
      style.textContent = `
        .debug-panel { display: none !important; }
        html.tr-nohud .hud { visibility: hidden !important; }
        html.tr-noui #ui { visibility: hidden !important; }
        html.tr-hide-screens .screen-layer, html.tr-hide-dialog .dialog-layer, html.tr-hide-pops .pop-layer,
        html.tr-hide-toasts .toast-layer { visibility: hidden !important; }
        * { caret-color: transparent !important; }
        :focus-visible { outline: none !important; }`;
      document.head.appendChild(style);
      // every sound the game makes goes through audio.play: record it on the trailer timeline instead
      const audio = B.controller.audio;
      audio.play = (cue, opts) => {
        if (TR.recording) TR.cues.push({ at: +(TR.gNow + (__V.t - TR.vAt) / 1000).toFixed(4), cue, opts: opts && typeof opts === 'object' ? { ...opts } : {} });
      };
      // boot ran in real time: pin the shared animation clock and the PRNG so every render matches
      B.settings.set('cameraSwing', false);
      B.settings.set('musicOn', false);
      return true;
    },
    /** After manual(): one step to flush the render loop's real-time remainder, then pin the clocks. */
    async pin() {
      await __V.step(1000 / 60);
      await __V.step(1000 / 60);
      W.time = 100;
      W.frames = 0;
      __V.seed(0xbec4c4e5);
      return true;
    },
    /** 'game' (HUD on), 'clean' (HUD hidden; pops, dialogs and screens stay), 'none' (no DOM UI at all). */
    hud(mode = 'clean', hide = []) {
      const c = document.documentElement.classList;
      for (const k of ['screens', 'dialog', 'pops', 'toasts']) c.toggle('tr-hide-' + k, hide.includes(k));
      c.toggle('tr-nohud', mode === 'clean' || mode === 'none');
      c.toggle('tr-noui', mode === 'none');
      return mode;
    },
    async run(src, maxFrames = 900) {
      let done = false, err = null, val;
      fn(src)(B, TR, W).then((v) => { val = v; done = true; }, (e) => { err = e; done = true; });
      let n = 0;
      while (!done && n < maxFrames) { await __V.step(1000 / 60); n++; }
      if (err) throw err;
      return { frames: n, done, val: val === undefined ? null : val };
    },
    async preroll(frames) { for (let i = 0; i < frames; i++) await __V.step(1000 / 60); return frames; },
    shot(spec) {
      TR.spec = spec;
      TR.fired = new Set();
      if (!spec.cam) B.lookAt(null);
      return true;
    },
    /** Camera pose at local time t for the current spec (null = the game's own rig). */
    pose(t) {
      const c = TR.spec?.cam;
      if (!c) return null;
      const dur = TR.spec.dur;
      const ease = c.ease === 'linear' ? (u) => u : c.ease === 'out' ? (u) => 1 - Math.pow(1 - u, 3) : c.ease === 'smoother' ? smoother : smooth;
      const u = ease(Math.max(0, Math.min(1, (t - (c.t0 || 0)) / ((c.t1 ?? dur) - (c.t0 || 0)))));
      if (c.orbit) {
        const o = c.orbit;
        const to = typeof o.to === 'string' ? sq(o.to, o.y ?? 0.6) : o.to;
        const az = lerp(o.az0, o.az1 ?? o.az0, u) * Math.PI / 180;
        const r = lerp(o.r0, o.r1 ?? o.r0, u);
        const h = lerp(o.h0, o.h1 ?? o.h0, u);
        return { from: [to[0] + Math.sin(az) * r, to[1] + h, to[2] + Math.cos(az) * r], to, fov: lerp(c.fov ?? 30, c.fov1 ?? c.fov ?? 30, u), focus: c.focus };
      }
      const P = (v) => (typeof v === 'string' ? sq(v, 0.6) : v);
      return { from: lerp3(P(c.from), P(c.from1 ?? c.from), u), to: lerp3(P(c.to), P(c.to1 ?? c.to), u), fov: lerp(c.fov ?? 30, c.fov1 ?? c.fov ?? 30, u), focus: c.focus };
    },
    async frame(t, gt) {
      TR.gNow = gt;
      TR.vAt = __V.t;
      const s = TR.spec;
      for (const [i, ev] of (s?.events || []).entries()) {
        if (t + 1e-6 >= ev[0] && !TR.fired.has(i)) {
          TR.fired.add(i);
          fn(ev[1])(B, TR, W).catch((e) => TR.errors.push(`${s.id}@${ev[0]}: ${e.message}`));
        }
      }
      const p = TR.pose(t);
      if (p) B.lookAt(p.from, p.to, p.fov, p.focus ?? 1.6);
      __MG.draw(gt);
      await __V.step(1000 / 60);
      return true;
    },
  };
})();
