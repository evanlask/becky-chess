// Becky Chess audio: synthesis primitives shared by cues, the polka and the ambience bed.
// Nothing in this file touches a browser global; every function takes the context it works on.

export const EPS = 1e-4;
export const SEMI = (n) => Math.pow(2, n / 12);
export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/** xorshift32: small, fast, deterministic. Returns a function giving floats in [0, 1). */
export function rng(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/**
 * Automate an AudioParam from a list of points relative to `t`.
 * Each point is [dt, value, kind] with kind 'l' (linear, default), 'e' (exponential) or 's' (step).
 * The first point is always a step. Exponential targets are clamped above zero.
 */
export function env(param, t, pts) {
  param.setValueAtTime(pts[0][1], t + pts[0][0]);
  for (let i = 1; i < pts.length; i++) {
    const [dt, v, k] = pts[i];
    const at = t + dt;
    if (k === 'e') param.exponentialRampToValueAtTime(v > EPS ? v : EPS, at);
    else if (k === 's') param.setValueAtTime(v, at);
    else param.linearRampToValueAtTime(v, at);
  }
}

/** Percussive attack/decay envelope that lands on exact zero. Returns the end time. */
export function perc(param, t, a, d, peak = 1) {
  env(param, t, [[0, 0], [a, peak], [a + d, peak * EPS, 'e'], [a + d + 0.004, 0]]);
  return t + a + d + 0.004;
}

/** A train of tiny grains on one gain param: list of [dt, peak, decay], sorted by dt. */
export function grains(param, t, list) {
  param.setValueAtTime(0, t);
  let last = 0;
  for (const [dt0, peak, dec] of list) {
    const dt = Math.max(dt0, last + 0.0005);
    param.setValueAtTime(0, t + dt);
    param.linearRampToValueAtTime(peak, t + dt + 0.0015);
    param.exponentialRampToValueAtTime(Math.max(peak * EPS, 1e-6), t + dt + 0.0015 + dec);
    param.linearRampToValueAtTime(0, t + dt + 0.0035 + dec);
    last = dt + 0.0035 + dec;
  }
  return t + last;
}

// ---------------------------------------------------------------- kit (per context)

// Harmonic tables (sine amplitudes, index 1 = fundamental) for PeriodicWaves.
const HARMONICS = {
  // tuba / trombone: strong low harmonics, smooth rolloff
  brass: [0, 1, 0.72, 0.52, 0.38, 0.27, 0.19, 0.13, 0.09, 0.06, 0.04, 0.03, 0.02],
  // accordion reed: buzzy, near-saw with a slight odd bias
  reed: [0, 1, 0.55, 0.5, 0.32, 0.33, 0.2, 0.2, 0.12, 0.12, 0.08, 0.07, 0.05, 0.05, 0.03, 0.03],
  // clarinet: odd harmonics dominate in the chalumeau/clarion register
  clar: [0, 1, 0.04, 0.55, 0.03, 0.3, 0.03, 0.16, 0.02, 0.09, 0.01, 0.05, 0.01, 0.03],
  // soft square for chiptune arpeggios
  chip: [0, 1, 0, 0.33, 0, 0.2, 0, 0.14, 0, 0.11, 0, 0.08, 0, 0.06],
  // wooden pipe / slide whistle
  pipe: [0, 1, 0.12, 0.05, 0.015],
};

export function createKit(ctx, stats) {
  const sr = ctx.sampleRate;
  const r = rng(0x5eed1e);
  const len = Math.floor(sr * 2);
  // One white and one pink noise buffer per context, reused by every voice (looped, random offset).
  const white = ctx.createBuffer(1, len, sr);
  const pink = ctx.createBuffer(1, len, sr);
  {
    const w = white.getChannelData(0);
    const p = pink.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, peak = 0;
    for (let i = 0; i < len; i++) {
      const x = r() * 2 - 1;
      w[i] = x * 0.9;
      b0 = 0.99886 * b0 + x * 0.0555179; b1 = 0.99332 * b1 + x * 0.0750759;
      b2 = 0.969 * b2 + x * 0.153852; b3 = 0.8665 * b3 + x * 0.3104856;
      b4 = 0.55 * b4 + x * 0.5329522; b5 = -0.7616 * b5 - x * 0.016898;
      const y = b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362;
      b6 = x * 0.115926;
      p[i] = y;
      if (Math.abs(y) > peak) peak = Math.abs(y);
    }
    for (let i = 0; i < len; i++) p[i] = (p[i] / peak) * 0.9;
    // Crossfade the loop seam so looped noise never clicks.
    const fade = Math.floor(sr * 0.01);
    for (const d of [w, p]) {
      for (let i = 0; i < fade; i++) {
        const a = i / fade;
        d[i] = d[i] * a + d[len - fade + i] * (1 - a);
      }
    }
  }
  const waves = {};
  const wave = (name) => {
    if (!waves[name]) {
      const h = HARMONICS[name];
      const real = new Float32Array(h.length);
      const imag = new Float32Array(h);
      waves[name] = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    }
    return waves[name];
  };
  const curves = {};
  const curve = (drive) => {
    const key = String(drive);
    if (!curves[key]) {
      const n = 1024;
      const c = new Float32Array(n);
      const norm = Math.tanh(drive);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        c[i] = Math.tanh(x * drive) / norm;
      }
      curves[key] = c;
    }
    return curves[key];
  };
  return { ctx, sr, stats, white, pink, wave, curve, hasPanner: typeof ctx.createStereoPanner === 'function' };
}

// ---------------------------------------------------------------- voices

/**
 * A voice owns every node it creates. When its last source ends, it disconnects all of them
 * and decrements the live counters in `kit.stats` (the leak check reads those).
 */
export class Voice {
  constructor(kit, dest, { level = 1, pan = 0, pitch = 1, variant = 0, intensity = 0.7, seed } = {}) {
    this.kit = kit;
    this.ctx = kit.ctx;
    this.p = pitch;
    this.variant = variant;
    this.intensity = intensity;
    this.rand = rng(seed ?? Math.floor(Math.random() * 4294967296));
    this.nodes = [];
    this.live = 0;
    this.closed = false;
    kit.stats.voices++;
    kit.stats.created++;
    if (kit.stats.voices > kit.stats.peakVoices) kit.stats.peakVoices = kit.stats.voices;
    const out = this.track(this.ctx.createGain());
    out.gain.value = level;
    if (pan && kit.hasPanner) {
      const p = this.track(this.ctx.createStereoPanner());
      p.pan.value = clamp(pan, -1, 1);
      out.connect(p);
      p.connect(dest);
    } else {
      out.connect(dest);
    }
    this.out = out;
  }

  track(node) {
    this.nodes.push(node);
    this.kit.stats.nodes++;
    return node;
  }

  /** Close now if nothing was started (defensive). */
  seal() { if (this.live === 0) this.close(); }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const n of this.nodes) { try { n.disconnect(); } catch { /* already gone */ } }
    this.kit.stats.nodes -= this.nodes.length;
    this.kit.stats.voices--;
    this.nodes.length = 0;
  }

  src(node, t0, t1, offset) {
    this.track(node);
    this.live++;
    node.onended = () => { node.onended = null; if (--this.live <= 0) this.close(); };
    if (offset !== undefined) node.start(t0, offset); else node.start(t0);
    node.stop(Math.max(t1, t0 + 0.001));
    return node;
  }

  gain(v = 0, dest = this.out) {
    const g = this.track(this.ctx.createGain());
    g.gain.value = v;
    if (dest) g.connect(dest);
    return g;
  }

  filter(type, f, Q = 0.707, dest = this.out, gainDb = 0) {
    const b = this.track(this.ctx.createBiquadFilter());
    b.type = type;
    b.frequency.value = f;
    b.Q.value = Q;
    if (gainDb) b.gain.value = gainDb;
    if (dest) b.connect(dest);
    return b;
  }

  shaper(drive, dest = this.out) {
    const s = this.track(this.ctx.createWaveShaper());
    s.curve = this.kit.curve(drive);
    s.oversample = '2x';
    if (dest) s.connect(dest);
    return s;
  }

  panner(pan, dest = this.out) {
    if (!this.kit.hasPanner) return null;
    const p = this.track(this.ctx.createStereoPanner());
    p.pan.value = clamp(pan, -1, 1);
    if (dest) p.connect(dest);
    return p;
  }

  /** Oscillator (type name or PeriodicWave name from the kit). Frequency is scaled by the voice pitch. */
  osc(type, f, t0, t1, dest) {
    const o = this.ctx.createOscillator();
    if (type === 'sine' || type === 'square' || type === 'sawtooth' || type === 'triangle') o.type = type;
    else o.setPeriodicWave(this.kit.wave(type));
    o.frequency.value = f * this.p;
    if (dest) o.connect(dest);
    return this.src(o, t0, t1);
  }

  /** Looped noise from the shared buffer, starting at a random offset. */
  noise(t0, t1, dest, kind = 'white') {
    const s = this.ctx.createBufferSource();
    s.buffer = kind === 'pink' ? this.kit.pink : this.kit.white;
    s.loop = true;
    if (dest) s.connect(dest);
    return this.src(s, t0, t1, this.rand() * 1.8);
  }

  /** Frequency automation (Hz values scaled by the voice pitch). */
  fenv(param, t, pts) {
    env(param, t, pts.map(([dt, v, k]) => [dt, v * this.p, k]));
  }

  /** Vibrato LFO into one or more detune params (cents). Returns the depth gain for further routing. */
  vib(params, t0, t1, rate, cents, delay = 0, rise = 0.15) {
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = rate;
    const depth = this.gain(0, null);
    lfo.connect(depth);
    for (const p of [].concat(params)) depth.connect(p);
    if (delay > 0 || rise > 0) env(depth.gain, t0, [[0, 0], [delay, 0, 's'], [delay + rise, cents]]);
    else depth.gain.value = cents;
    this.src(lfo, t0, t1);
    return depth;
  }
}
