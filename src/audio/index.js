// Becky Chess audio engine. Everything is synthesized with Web Audio at runtime.
// Importing this module touches no browser globals; the AudioContext is created by unlock().
//
//   import { createAudio } from './audio/index.js';
//   const audio = createAudio({ settings: { master, sfx, music, muted } });
//   button.onclick = () => audio.unlock().then(() => audio.music.start());
//   audio.play('capture', { pan: -0.3, intensity: 0.9 });
//
import { createKit, Voice, clamp, SEMI } from './kit.js';
import { CUES, CUE_NAMES, TARGET_PEAK_DB } from './cues.js';
import { createPolka, BPM } from './polka.js';
import { createAmbience } from './ambience.js';

export { CUES, CUE_NAMES, TARGET_PEAK_DB, BPM };

export const DEFAULTS = Object.freeze({ master: 0.8, sfx: 0.8, music: 0.45, muted: false });
const BUSES = ['master', 'sfx', 'music'];
const LOG_MAX = 64;
const MAX_VOICES = 160;

const num01 = (x, d) => { const n = Number(x); return Number.isFinite(n) ? clamp(n, 0, 1) : d; };

/** Gain for a cue at a given intensity (0..1): quiet but present at 0, full at 1. */
export const intensityGain = (i) => 0.3 + 0.7 * i;

function normOpts(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const pan = Number(o.pan);
  const pitch = Number(o.pitch);
  const variant = Number(o.variant);
  const seed = Number(o.seed);
  return {
    pan: Number.isFinite(pan) ? clamp(pan, -1, 1) : 0,
    intensity: num01(o.intensity, 0.7),
    pitch: Number.isFinite(pitch) ? clamp(pitch, -24, 24) : 0,
    variant: Number.isFinite(variant) ? Math.max(0, Math.floor(variant)) : 0,
    seed: Number.isFinite(seed) ? seed >>> 0 : undefined,
  };
}

/**
 * Start one cue on `dest` at time `t`. Shared by the live engine and the offline renderer.
 * `random` jitters pitch by the cue's humanize amount (off for deterministic renders).
 */
export function startCue(kit, dest, name, t, opts, random = true) {
  const def = CUES[name];
  const o = normOpts(opts);
  const cents = random && def.jitter ? (Math.random() * 2 - 1) * def.jitter : 0;
  const v = new Voice(kit, dest, {
    level: def.trim * intensityGain(o.intensity),
    pan: o.pan,
    pitch: SEMI(o.pitch + cents / 100),
    variant: o.variant,
    intensity: o.intensity,
    seed: o.seed,
  });
  def.fn(v, t, o);
  v.seal();
  return v;
}

/** Build the routing graph on a context: voices → sfx/music → master → compressor → destination. */
function buildGraph(ctx, stats, { compressor = true } = {}) {
  const kit = createKit(ctx, stats);
  const master = ctx.createGain();
  const sfx = ctx.createGain();
  const music = ctx.createGain();
  sfx.connect(master);
  music.connect(master);
  let comp = null;
  if (compressor) {
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    comp.knee.value = 8;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    master.connect(comp);
    comp.connect(ctx.destination);
  } else {
    master.connect(ctx.destination);
  }
  const polka = createPolka(kit, music);
  const amb = createAmbience(kit, sfx);
  return { ctx, kit, master, sfx, music, comp, polka, amb };
}

const newStats = () => ({ voices: 0, nodes: 0, created: 0, peakVoices: 0 });

export function createAudio({ settings } = {}) {
  const s = settings || {};
  const vol = { master: num01(s.master, DEFAULTS.master), sfx: num01(s.sfx, DEFAULTS.sfx), music: num01(s.music, DEFAULTS.music) };
  let muted = !!s.muted;
  let g = null; // graph, once unlocked
  let unlockPromise = null;
  let unlockAt = 0;
  let hidden = false;
  let onVis = null;
  let musicIntensity = 0.6;
  const warned = new Set();
  const stats = newStats();
  const log = [];

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const record = (cue, opts) => {
    log.push({ t: Math.round(now() - unlockAt), cue, opts: opts && typeof opts === 'object' ? { ...opts } : {} });
    if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX);
  };
  const ramp = (param, v, dur) => {
    const t = g.ctx.currentTime;
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    param.linearRampToValueAtTime(v, t + dur);
  };
  const masterTarget = () => (muted ? 0 : vol.master);
  const wake = () => {
    if (g && !hidden && g.ctx.state === 'suspended') g.ctx.resume().catch(() => {});
  };

  function createContext() {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return null;
    let ctx;
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = new AC(); }
    const graph = buildGraph(ctx, stats);
    graph.master.gain.value = masterTarget();
    graph.sfx.gain.value = vol.sfx;
    graph.music.gain.value = vol.music;
    graph.polka.setIntensity(musicIntensity);
    // Safari/iOS: a one-sample silent buffer started inside the gesture fully unlocks output.
    try {
      const b = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.connect(ctx.destination);
      src.onended = () => src.disconnect();
      src.start(0);
    } catch { /* ignore */ }
    const doc = globalThis.document;
    if (doc && typeof doc.addEventListener === 'function') {
      onVis = () => {
        hidden = doc.visibilityState === 'hidden';
        if (!g) return;
        if (hidden) g.ctx.suspend().catch(() => {});
        else g.ctx.resume().catch(() => {});
      };
      doc.addEventListener('visibilitychange', onVis);
      hidden = doc.visibilityState === 'hidden';
    }
    return graph;
  }

  const engine = {
    unlock() {
      try {
        if (!g) {
          g = createContext();
          if (g) unlockAt = now();
        }
        if (!g) return unlockPromise || (unlockPromise = Promise.resolve());
        // resume() must be called synchronously inside the gesture; repeat calls retry it.
        const p = g.ctx.state === 'running' ? Promise.resolve() : g.ctx.resume();
        unlockPromise = Promise.resolve(p).catch(() => {}).then(() => {});
        return unlockPromise;
      } catch {
        return Promise.resolve();
      }
    },

    play(cue, opts) {
      try {
        if (!g) return;
        record(cue, opts);
        if (!Object.prototype.hasOwnProperty.call(CUES, cue)) {
          if (!warned.has(cue)) { warned.add(cue); console.warn(`[audio] unknown cue "${cue}"`); }
          return;
        }
        wake();
        if (stats.voices >= MAX_VOICES) return;
        startCue(g.kit, g.sfx, cue, g.ctx.currentTime + 0.004, opts);
      } catch { /* never throw into the game */ }
    },

    setVolume(bus, v) {
      if (!BUSES.includes(bus)) return;
      vol[bus] = num01(v, vol[bus]);
      if (!g) return;
      try {
        if (bus === 'master') ramp(g.master.gain, masterTarget(), 0.05);
        else ramp(g[bus].gain, vol[bus], 0.05);
      } catch { /* ignore */ }
    },

    setMuted(m) {
      muted = !!m;
      if (!g) return;
      try { ramp(g.master.gain, masterTarget(), 0.03); } catch { /* ignore */ }
    },

    music: {
      start() {
        try {
          if (!g) return;
          wake();
          if (g.polka.start()) record('music:start', { intensity: musicIntensity });
        } catch { /* ignore */ }
      },
      stop() {
        try { if (g && g.polka.stop()) record('music:stop', {}); } catch { /* ignore */ }
      },
      get playing() { return !!g && g.polka.playing; },
      setIntensity(x) {
        const n = Number(x);
        if (!Number.isFinite(n)) return;
        musicIntensity = clamp(n, 0, 1);
        try { if (g) g.polka.setIntensity(musicIntensity); } catch { /* ignore */ }
      },
    },

    ambience: {
      start() { try { if (g) { wake(); g.amb.start(); } } catch { /* ignore */ } },
      stop() { try { if (g) g.amb.stop(); } catch { /* ignore */ } },
      get playing() { return !!g && g.amb.playing; },
    },

    state() {
      return {
        unlocked: !!g,
        muted,
        volumes: { ...vol },
        musicPlaying: !!g && g.polka.playing,
        ambiencePlaying: !!g && g.amb.playing,
        contextState: g ? g.ctx.state : 'none',
      };
    },

    log,

    /** Extras for debugging and E2E checks (not part of the contract's required surface). */
    debug: {
      stats: () => ({ ...stats }),
      get context() { return g ? g.ctx : null; },
      get musicStep() { return g ? g.polka.step : 0; },
      get musicIntensity() { return musicIntensity; },
    },

    dispose() {
      try {
        if (!g) return;
        g.polka.dispose();
        g.amb.dispose();
        const doc = globalThis.document;
        if (onVis && doc) doc.removeEventListener('visibilitychange', onVis);
        onVis = null;
        const ctx = g.ctx;
        g = null;
        unlockPromise = null;
        ctx.close().catch(() => {});
      } catch { /* ignore */ }
    },
  };
  return engine;
}

/**
 * Render cues, music and/or ambience with an OfflineAudioContext (browser only).
 *   spec = { seconds, sampleRate = 48000, chain: 'raw' | 'mix', volumes, cues: [{ cue, at, opts }],
 *            music: { intensity, fromStep } | null, ambience: bool }
 * 'raw' bypasses the compressor and sets all buses to 1 (what the headroom spec measures);
 * 'mix' uses the full game chain with `volumes` (defaults to DEFAULTS).
 * Resolves { buffer, stats } where stats are the voice/node counters after rendering.
 */
export async function renderOffline(spec) {
  const OAC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!OAC) throw new Error('OfflineAudioContext unavailable');
  const sr = spec.sampleRate || 48000;
  const seconds = spec.seconds || 1;
  const ctx = new OAC(2, Math.ceil(seconds * sr), sr);
  const stats = newStats();
  const mix = spec.chain === 'mix';
  const graph = buildGraph(ctx, stats, { compressor: mix });
  const v = { ...DEFAULTS, ...(spec.volumes || {}) };
  graph.master.gain.value = mix ? v.master : 1;
  graph.sfx.gain.value = mix ? v.sfx : 1;
  graph.music.gain.value = mix ? v.music : 1;
  if (spec.music) graph.polka.renderSpan(spec.music.at || 0, seconds, spec.music);
  if (spec.ambience) graph.amb.renderSpan(0, seconds);
  for (const c of spec.cues || []) startCue(graph.kit, graph.sfx, c.cue, c.at || 0, c.opts, !!spec.jitter);
  const buffer = await ctx.startRendering();
  await new Promise((r) => setTimeout(r, 30)); // let 'ended' events drain
  return { buffer, stats: { ...stats } };
}
