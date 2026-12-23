// Becky Chess audio: the oompah polka. 132 BPM, 2/4, F major, 16-bar form (8-bar A, 8-bar B),
// with a four-pass rotation of lead colors so it stays fresh over a long game.
// Tuba on the beats, accordion chords on the off-beats, clarinet (or accordion) melody on top.
import { Voice, env, perc, mtof, SEMI, rng, clamp, EPS } from './kit.js';

export const BPM = 132;
export const STEP = 60 / BPM / 2; // one eighth note
export const BARS = 16;
const STEPS_PER_BAR = 4;

const CHORDS = {
  F: { bass: [41, 36], acc: [60, 65, 69] },
  C7: { bass: [36, 43], acc: [58, 60, 64, 67] },
  Bb: { bass: [46, 41], acc: [58, 62, 65] },
  G7: { bass: [43, 38], acc: [59, 62, 65, 67] },
};
export const FORM = ['F', 'F', 'C7', 'C7', 'C7', 'C7', 'F', 'F', 'Bb', 'Bb', 'F', 'F', 'G7', 'C7', 'C7', 'F'];

// Melody per bar: [midi | null, length in eighths]. Each bar adds up to 4 eighths.
const MELODY = [
  [[72, 1], [69, 1], [72, 1], [77, 1]],
  [[81, 1.5], [79, 0.5], [77, 1], [72, 1]],
  [[76, 1], [79, 1], [76, 1], [72, 1]],
  [[70, 1.5], [72, 0.5], [74, 1], [76, 1]],
  [[79, 1], [77, 1], [76, 1], [74, 1]],
  [[72, 1], [76, 1], [79, 1], [82, 1]],
  [[81, 1.5], [79, 0.5], [77, 1], [72, 1]],
  [[77, 2], [null, 2]],
  [[74, 1], [77, 1], [82, 1], [77, 1]],
  [[74, 1.5], [72, 0.5], [70, 1], [74, 1]],
  [[72, 1], [69, 1], [72, 1], [77, 1]],
  [[81, 1], [82, 0.5], [81, 0.5], [79, 1], [77, 1]],
  [[74, 1], [71, 1], [74, 1], [77, 1]],
  [[76, 1], [79, 1], [76, 1], [70, 1]],
  [[79, 0.5], [81, 0.5], [79, 0.5], [77, 0.5], [76, 1], [74, 1]],
  [[77, 1], [72, 1], [77, 1], [null, 1]],
];
// Pre-computed melody events: per bar, [offsetInEighths, midi, lengthInEighths].
const MEL_EVENTS = MELODY.map((bar) => {
  const out = [];
  let o = 0;
  for (const [m, len] of bar) { if (m !== null) out.push([o, m, len]); o += len; }
  return out;
});

// Tuba walk-ups into the B section and back to the top. [step, midi, lengthInEighths]
const TUBA_WALK = {
  7: [[0, 41, 1.6], [2, 43, 0.85], [3, 45, 0.85]],
  15: [[0, 41, 1.6], [2, 36, 0.85], [3, 40, 0.85]],
};

// Diatonic third below in F major (B natural over G7 drops a minor third to G).
const F_MAJOR = [5, 7, 9, 10, 0, 2, 4];
function thirdBelow(m) {
  const i = F_MAJOR.indexOf(m % 12);
  if (i < 0) return m - 4;
  const target = F_MAJOR[(i + 5) % 7];
  let d = (m % 12) - target;
  if (d <= 0) d += 12;
  return m - d;
}

// Bus levels inside the band (calibrated so the full band peaks near -6 dBFS on a unity music bus).
const MIX = { tuba: 0.2, acc: 0.11, mel: 0.18, perc: 0.15 };

export function createPolka(kit, dest) {
  const ctx = kit.ctx;
  const out = ctx.createGain();
  out.gain.value = 0;
  out.connect(dest);
  const bus = {};
  for (const k of Object.keys(MIX)) {
    bus[k] = ctx.createGain();
    bus[k].gain.value = MIX[k];
    bus[k].connect(out);
  }
  const r = rng(0xb0a7);
  let intensity = 0.6;
  let step = 0; // global eighth-note counter; survives stop/start
  let nextTime = 0;
  let timer = null;
  let stopTimer = null;
  let playing = false;
  let pumping = false;

  const melGain = (i) => clamp((i - 0.12) / 0.3, 0, 1);
  const percGain = (i) => clamp((i - 0.35) / 0.55, 0, 1);
  function applyIntensity(at, tc = 0.25) {
    bus.mel.gain.setTargetAtTime(MIX.mel * melGain(intensity), at, tc);
    bus.perc.gain.setTargetAtTime(MIX.perc * percGain(intensity), at, tc);
  }
  bus.mel.gain.value = MIX.mel * melGain(intensity);
  bus.perc.gain.value = MIX.perc * percGain(intensity);

  // ------------------------------------------------------------ instruments
  function tuba(t, m, dur, vel) {
    const v = new Voice(kit, bus.tuba, { level: vel, seed: 1 });
    const g = v.gain(0);
    const lp = v.filter('lowpass', 400, 1.4, g);
    v.osc('brass', mtof(m), t, t + dur + 0.1, lp);
    env(lp.frequency, t, [[0, 260], [0.03, 1100, 'e'], [dur, 380, 'e']]);
    env(g.gain, t, [[0, 0], [0.016, 1], [0.08, 0.72], [dur, 0.55], [dur + 0.07, EPS, 'e'], [dur + 0.074, 0]]);
  }

  function accordion(t, notes, dur, vel, dest = bus.acc, bright = 2800) {
    const v = new Voice(kit, dest, { level: vel, seed: 2 });
    const g = v.gain(0);
    const lp = v.filter('lowpass', bright, 0.8, g);
    const n = 1 / Math.sqrt(notes.length);
    const pre = v.gain(n, lp);
    for (const m of notes) {
      const f = mtof(m);
      v.osc('reed', f * SEMI(-0.08), t, t + dur + 0.08, pre);
      v.osc('reed', f * SEMI(0.09), t, t + dur + 0.08, pre);
    }
    env(g.gain, t, [[0, 0], [0.012, 1], [dur, 0.72], [dur + 0.06, EPS, 'e'], [dur + 0.064, 0]]);
  }

  function clarinet(t, m, dur, vel) {
    const v = new Voice(kit, bus.mel, { level: vel, seed: 3 });
    const g = v.gain(0);
    const lp = v.filter('lowpass', 3400, 0.7, g);
    const o = v.osc('clar', mtof(m), t, t + dur + 0.1, lp);
    if (dur > 0.3) v.vib(o.detune, t, t + dur + 0.1, 5.4, 14, 0.14, 0.15);
    env(g.gain, t, [[0, 0], [0.022, 1], [Math.max(0.03, dur - 0.02), 0.82], [dur + 0.07, EPS, 'e'], [dur + 0.074, 0]]);
  }

  function kickDrum(t, vel) {
    const v = new Voice(kit, bus.perc, { level: vel, seed: 4 });
    const g = v.gain(0);
    const o = v.osc('sine', 100, t, t + 0.16, g);
    env(o.frequency, t, [[0, 105], [0.09, 50, 'e']]);
    perc(g.gain, t, 0.002, 0.14, 1);
  }

  function chick(t, vel) {
    const v = new Voice(kit, bus.perc, { level: vel, seed: 5 + (step & 7) });
    const g = v.gain(0);
    const bp = v.filter('bandpass', 3800, 0.7, g);
    v.noise(t, t + 0.08, bp);
    perc(g.gain, t, 0.001, 0.06, 0.55);
    const tg = v.gain(0);
    v.osc('triangle', 190, t, t + 0.05, tg);
    perc(tg.gain, t, 0.001, 0.035, 0.35);
  }

  function crash(t, vel) {
    const v = new Voice(kit, bus.perc, { level: vel, seed: 6 });
    const g = v.gain(0);
    const hp = v.filter('highpass', 5000, 0.7, g);
    v.noise(t, t + 1.3, hp);
    env(g.gain, t, [[0, 0], [0.003, 0.5], [0.06, 0.25], [1.2, EPS, 'e'], [1.204, 0]]);
  }

  // ------------------------------------------------------------ sequencing
  function scheduleStep(s, t) {
    const bar = Math.floor(s / STEPS_PER_BAR) % BARS;
    const sb = s % STEPS_PER_BAR;
    const pass = Math.floor(s / (STEPS_PER_BAR * BARS));
    const mode = pass % 4; // 0 clarinet, 1 clarinet + harmony, 2 accordion lead, 3 clarinet + accordion unison
    const ch = CHORDS[FORM[bar]];
    const hum = () => (r() - 0.5) * 0.006;
    const vel = () => 0.9 + r() * 0.12;

    // tuba
    const tubaEv = TUBA_WALK[bar] || [[0, ch.bass[0], 1.5], [2, ch.bass[1], 1.5]];
    for (const [st, m, len] of tubaEv) if (st === sb) tuba(t + hum(), m, len * STEP * 0.85, (sb === 0 ? 1 : 0.9) * vel());

    // accordion off-beats
    if (sb === 1 || sb === 3) accordion(t + hum(), ch.acc, 0.15, (sb === 1 ? 1 : 0.92) * vel());

    // melody notes beginning inside this step
    const legato = bar >= 8;
    for (const [o, m, len] of MEL_EVENTS[bar]) {
      if (o < sb || o >= sb + 1) continue;
      const tt = t + (o - sb) * STEP + hum();
      const d = len * STEP * (legato ? 0.95 : 0.8);
      const lv = (o === 0 ? 1 : 0.88) * vel();
      if (mode !== 2) clarinet(tt, m, d, lv);
      if (mode === 2 || mode === 3) accordion(tt, [m], d, lv * (mode === 3 ? 0.5 : 0.85), bus.mel, 3600);
      if (mode === 1 || intensity >= 0.85) clarinet(tt + 0.004, thirdBelow(m), d, lv * 0.5);
    }

    // light percussion (faded in by intensity)
    if (sb === 0 || sb === 2) kickDrum(t, sb === 0 ? 1 : 0.8);
    else chick(t, 0.8);
    if (bar === 0 && sb === 0 && pass > 0 && intensity >= 0.75) crash(t, 0.8);
  }

  function pump() {
    const now = ctx.currentTime;
    if (nextTime < now - 0.05) nextTime = now + 0.03; // fell behind (tab throttled): rejoin the grid
    while (nextTime < now + 0.1) {
      scheduleStep(step, nextTime);
      step++;
      nextTime += STEP;
    }
  }

  function loop() {
    if (!pumping) return;
    try { pump(); } catch { /* keep the band playing */ }
    timer = setTimeout(loop, 25);
  }

  return {
    get playing() { return playing; },
    get step() { return step; },
    get intensity() { return intensity; },
    start() {
      if (playing) return false;
      playing = true;
      const now = ctx.currentTime;
      if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(out.gain.value, now);
      out.gain.linearRampToValueAtTime(1, now + 0.06);
      if (!pumping) {
        pumping = true;
        nextTime = Math.max(nextTime, now + 0.05);
        loop();
      }
      return true;
    },
    stop() {
      if (!playing) return false;
      playing = false;
      const now = ctx.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setValueAtTime(out.gain.value, now);
      out.gain.linearRampToValueAtTime(0, now + 0.4);
      stopTimer = setTimeout(() => {
        stopTimer = null;
        pumping = false;
        if (timer) { clearTimeout(timer); timer = null; }
      }, 450);
      return true;
    },
    setIntensity(x) {
      const n = Number(x);
      if (!Number.isFinite(n)) return;
      intensity = clamp(n, 0, 1);
      applyIntensity(ctx.currentTime);
    },
    /** Offline rendering: schedule everything between t0 and t1 at once. */
    renderSpan(t0, t1, { intensity: i = intensity, fromStep = 0 } = {}) {
      intensity = clamp(i, 0, 1);
      bus.mel.gain.value = MIX.mel * melGain(intensity);
      bus.perc.gain.value = MIX.perc * percGain(intensity);
      out.gain.setValueAtTime(1, 0);
      let s = fromStep;
      for (let t = t0; t < t1; t += STEP) scheduleStep(s++, t);
      // fade the tail so the preview doesn't end on a cut
      out.gain.setValueAtTime(1, Math.max(0, t1 - 0.6));
      out.gain.linearRampToValueAtTime(0, t1);
    },
    dispose() {
      pumping = false;
      playing = false;
      if (timer) clearTimeout(timer);
      if (stopTimer) clearTimeout(stopTimer);
      timer = stopTimer = null;
      try { out.disconnect(); } catch { /* ignore */ }
    },
  };
}
