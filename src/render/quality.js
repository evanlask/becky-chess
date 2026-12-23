// Grill Power: pick a render quality for whatever device this is, and step down at runtime if frames
// run long. Tiers only change uniforms, loop counts and target sizes (see post.js), so moving between
// rungs never compiles a shader.

// the automatic ladder, best first
export const LADDER = Object.freeze([
  { tier: 'footlong', scale: 1, bloom: true },
  { tier: 'footlong', scale: 0.85, bloom: true },
  { tier: 'regular', scale: 1, bloom: true },
  { tier: 'regular', scale: 0.85, bloom: true },
  { tier: 'lite', scale: 1, bloom: false },
  { tier: 'lite', scale: 0.8, bloom: false },
]);
const RUNG = { footlong: 0, regular: 2, lite: 4 };

/** The GPU's name as the browser reports it ('' if hidden). */
export function gpuName(renderer) {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || '';
  } catch {
    return '';
  }
}

/**
 * A first guess from the GPU name and the device; benchmark() refines it. `floor` is the best rung the
 * benchmark may pick: phones never go above Regular x0.85 and touch tablets above Regular, since a cool
 * device benchmarks far better than it plays ten minutes later.
 */
export function guessRung(renderer) {
  const g = guessRaw(renderer);
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  const small = Math.min(window.screen?.width || 9999, window.screen?.height || 9999) < 820;
  g.floor = coarse ? (small ? 3 : 2) : 0;
  return g;
}

function guessRaw(renderer) {
  const g = gpuName(renderer);
  const small = Math.min(window.screen?.width || 9999, window.screen?.height || 9999) < 820;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  if (/swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/i.test(g)) return { rung: 5, gpu: g, why: 'software renderer' };
  if (coarse && small) return { rung: 4, gpu: g, why: 'phone-sized touch screen' };
  if (/apple m\d+ (pro|max|ultra)|geforce rtx|rtx \d|radeon rx|radeon pro|arc\(tm\) a|arc a\d/i.test(g)) return { rung: 0, gpu: g, why: 'strong GPU' };
  if (/intel.*(hd|uhd) graphics|mali|adreno|powervr|videocore/i.test(g)) return { rung: 3, gpu: g, why: 'integrated / mobile GPU' };
  return { rung: 2, gpu: g, why: 'default' };
}

// Benchmark thresholds, in ms per frame measured over a batch (see benchmark()). On an idle M3 Max a
// batch costs ~3 ms a frame on Lite, ~3.5 on Regular and ~4.6 on Footlong (most of it is the browser
// translating WebGL calls, not the GPU), and ~9 on Footlong with other GPU work running. The bars leave
// that machine on Footlong when busy and step a device down only when its frames take most of a 60 fps
// budget (16.7 ms); the safety net handles whatever a short test can't see.
const BAR = {
  footlong: [11, 13.5], // rung 0, rung 1
  tryFootlong: 9, // a Regular result at or under this is worth timing Footlong for
  regular: [11.5, 14, 19], // rungs 2, 3, 4; slower is rung 5
  strongBonus: 1.5, // a GPU known to be strong gets this much benefit of the doubt on Footlong
};
const BATCH_BUDGET = 30; // ms of rendering per animation frame while benchmarking (no long task)
const BATCHES = 3;

/**
 * Measure this device and settle on a rung. A sample is a batch of frames between two GPU syncs (a 1x1
 * readPixels from the canvas, which every browser allows): timing single frames would measure the
 * pipeline's latency (several frames deep in a browser) rather than its throughput. Timer queries are
 * not used: on Metal-backed browsers they serialise the GPU and add milliseconds each, and some browsers
 * have none, so every browser takes this same path.
 *
 * Each batch runs in its own animation frame, so the test never blocks the page for long. `render(dt)`
 * draws one full frame; the first frame of each batch gets the real time step (the scene keeps moving),
 * the rest dt = 0. Starts at the rung already showing and only switches tier when the answer needs it.
 * `floor`: the best rung the caller will accept (guessRung); Footlong isn't timed when it can't be chosen.
 * `aborted()`: true once the caller no longer wants an answer (a tier was chosen meanwhile); the test
 * stops at its next frame and leaves the tier alone.
 * Resolves { rung, ms } (ms: the measurements, for the debug status); on any error, keeps `startRung`.
 */
export async function benchmark(renderer, apply, render, startRung, { floor = 0, aborted = () => false } = {}) {
  const gl = renderer.getContext();
  const px = new Uint8Array(4);
  const sync = () => {
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    // a lost context draws nothing, so it would time at ~0 ms and pick Footlong
    if (gl.isContextLost()) throw new Error('context lost');
  };
  let lastTick = performance.now();
  const ABORT = new Error('aborted');
  const tick = () => new Promise((res, rej) => requestAnimationFrame((now) => {
    if (aborted()) return rej(ABORT);
    const dt = Math.min(0.05, Math.max(0, (now - lastTick) / 1000));
    lastTick = now;
    res(dt);
  }));
  /** ms per frame for one tier: a short batch to settle new targets and estimate, then timed batches. */
  const timeTier = async (q) => {
    apply(q);
    let dt = await tick();
    sync();
    let t0 = performance.now();
    render(dt);
    render(0);
    sync();
    const est = Math.max(0.5, (performance.now() - t0) / 2);
    const n = Math.max(2, Math.min(8, Math.floor(BATCH_BUDGET / est)));
    const v = [];
    for (let b = 0; b < BATCHES + 2 && (b < BATCHES || noisy(v)); b++) {
      dt = await tick();
      sync(); // whatever ran before (uploads, the page's own frame) is not ours
      t0 = performance.now();
      render(dt);
      for (let i = 1; i < n; i++) render(0);
      sync();
      v.push((performance.now() - t0) / n);
    }
    v.sort((a, b) => a - b);
    return { ms: v[v.length >> 1], noisy: noisy(v), n };
  };
  const log = { guess: startRung };
  const note = (k, r) => {
    log[k] = +r.ms.toFixed(2);
    if (r.noisy) log.noisy = true;
  };
  try {
    const bonus = startRung === 0 ? BAR.strongBonus : 0;
    const footRung = (ms) => (ms <= BAR.footlong[0] + bonus ? 0 : ms <= BAR.footlong[1] + bonus ? 1 : -1);
    const regRung = (ms) => {
      const i = BAR.regular.findIndex((bar) => ms <= bar);
      return i < 0 ? 5 : i + 2;
    };
    let rung;
    const footlongOk = floor <= 1;
    if (startRung <= 1 && footlongOk) {
      // showing Footlong already: a fast answer here needs no tier switch at all
      const f = await timeTier(LADDER[RUNG.footlong]);
      note('footlong', f);
      rung = footRung(f.ms);
    }
    if (rung === undefined || rung < 0) {
      const r = await timeTier(LADDER[RUNG.regular]);
      note('regular', r);
      rung = regRung(r.ms);
      if (rung === 2 && startRung > 1 && footlongOk && r.ms <= BAR.tryFootlong) {
        const f = await timeTier(LADDER[RUNG.footlong]);
        note('footlong', f);
        const fr = footRung(f.ms);
        if (fr >= 0) rung = fr;
      }
    }
    // timings that never settled (other work on the machine): don't promote past the first guess
    if (log.noisy) rung = Math.max(rung, startRung);
    apply(LADDER[rung]);
    return { rung, ms: log };
  } catch (err) {
    if (err === ABORT) return { rung: startRung, ms: { ...log, aborted: true } };
    apply(LADDER[startRung]);
    return { rung: startRung, ms: { ...log, error: String(err?.message || err) } };
  }
}

/** Batches disagree by more than their median: the machine is doing something else as well. */
function noisy(v) {
  if (v.length < 3) return false;
  const s = [...v].sort((a, b) => a - b);
  return s[s.length - 1] - s[0] > s[s.length >> 1];
}

/**
 * Safety net. Feed it the time between rendered frames; it steps down a rung when the average stays
 * above ~46 fps worth for a couple of seconds, and cautiously back up (never above `ceiling`).
 */
export class Governor {
  constructor({ rung, apply, onChange = () => {} }) {
    this.rung = rung;
    this.ceiling = rung;
    this.apply = apply;
    this.onChange = onChange;
    this.enabled = true;
    this.win = new Float32Array(120);
    this.n = 0;
    this.i = 0;
    this.sum = 0;
    this.calm = 0; // seconds of comfortable frames
    this.cooldown = 3; // seconds before judging (load, after a change)
    this.lastDown = -1e9;
    this.lastUp = -1e9;
    this.t = 0;
  }

  reset(cooldown = 2) {
    this.n = 0;
    this.i = 0;
    this.sum = 0;
    this.calm = 0;
    this.cooldown = cooldown;
  }

  set(rung) {
    if (rung === this.rung) return;
    this.rung = rung;
    this.apply(LADDER[rung]);
    this.onChange(rung, LADDER[rung]);
    this.reset(2.5);
  }

  /** ms since the previous rendered frame. */
  frame(ms) {
    if (!this.enabled) return;
    const s = ms / 1000;
    this.t += s;
    if (document.hidden || ms > 220) { this.reset(1); return; } // stalls, tab switches, debugger
    if (this.cooldown > 0) { this.cooldown -= s; return; }
    if (this.n === this.win.length) this.sum -= this.win[this.i];
    else this.n++;
    this.win[this.i] = ms;
    this.sum += ms;
    this.i = (this.i + 1) % this.win.length;
    if (this.n < this.win.length) return;
    const avg = this.sum / this.n;
    if (avg > 21.5 && this.rung < LADDER.length - 1) {
      this.lastDown = this.t;
      // stepping down soon after stepping up: that rung is too much, stop trying it
      if (this.t - this.lastUp < 12) this.ceiling = this.rung + 1;
      this.set(this.rung + 1);
      return;
    }
    this.calm = avg < 17.4 ? this.calm + s : 0;
    if (this.calm > 25 && this.rung > this.ceiling) {
      this.lastUp = this.t;
      this.set(this.rung - 1);
    }
  }
}

export { RUNG };
