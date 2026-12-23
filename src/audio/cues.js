// Becky Chess audio: the 24 one-shot cues.
// Each entry: { dur (expected seconds, checked by the offline render), trim (gain that puts a
// single cue at intensity 1 near its target peak), jitter (random detune in cents per play),
// desc, fn(v, t, o) } where v is a Voice and o = { intensity, variant }.
import { env, perc, grains, SEMI, mtof, EPS } from './kit.js';

// ---------------------------------------------------------------- shared instruments

/** Soft wooden plop: falling sine body plus a resonant click. */
function plop(v, t, f = 480, amp = 1, dest = v.out) {
  const g = v.gain(0, dest);
  const o = v.osc('sine', f, t, t + 0.14, g);
  v.fenv(o.frequency, t, [[0, f], [0.05, f * 0.45, 'e']]);
  perc(g.gain, t, 0.002, 0.11, amp);
  const body = v.gain(0, dest);
  const o2 = v.osc('sine', f * 0.32, t, t + 0.1, body);
  v.fenv(o2.frequency, t, [[0, f * 0.32], [0.06, f * 0.18, 'e']]);
  perc(body.gain, t, 0.002, 0.07, amp * 0.5);
  const cg = v.gain(0, dest);
  const bp = v.filter('bandpass', f * 3.6, 7, cg);
  v.noise(t, t + 0.05, bp);
  perc(cg.gain, t, 0.0008, 0.03, amp * 1.4);
}

/**
 * Kazoo phrase: sawtooth through a soft clipper and nasal formants, with scoops into each note,
 * vibrato, a fast "buzz" flutter and legato dips between notes.
 * notes: [[dt, midi, dur]]. opts.doit: semitones of upward rip at the very end.
 */
function kazoo(v, t, notes, { amp = 1, vib = 28, vibRate = 5.6, detune = 0, doit = 0, dest = v.out } = {}) {
  const first = notes[0][0];
  const lastN = notes[notes.length - 1];
  const end = lastN[0] + lastN[2];
  const tail = doit ? 0.16 : 0.07;
  const g = v.gain(0, dest);
  const lp = v.filter('lowpass', 4800, 0.7, g);
  const f2 = v.filter('peaking', 1900, 2.2, lp, 7);
  const f1 = v.filter('peaking', 720, 1.6, f2, 8);
  const hp = v.filter('highpass', 220, 0.7, f1);
  const sh = v.shaper(2.4, hp);
  const pre = v.gain(0.8, sh);
  const o = v.osc('sawtooth', mtof(notes[0][1]), t + first, t + end + tail + 0.02, pre);
  o.detune.value = detune;
  // pitch: scoop up into each note
  const fp = o.frequency;
  for (const [dt, m] of notes) {
    const f = mtof(m) * v.p;
    fp.setValueAtTime(f * SEMI(-1.2), t + dt);
    fp.exponentialRampToValueAtTime(f, t + dt + 0.045);
  }
  if (doit) {
    const f = mtof(lastN[1]) * v.p;
    fp.setValueAtTime(f, t + end - 0.02);
    fp.exponentialRampToValueAtTime(f * SEMI(doit), t + end + tail);
  }
  // amplitude articulation
  const ga = g.gain;
  ga.setValueAtTime(0, t + first);
  for (let i = 0; i < notes.length; i++) {
    const [dt, , dur] = notes[i];
    const next = notes[i + 1];
    const legato = next && next[0] - (dt + dur) < 0.03;
    ga.linearRampToValueAtTime(amp, t + dt + 0.014);
    ga.setValueAtTime(amp, t + dt + Math.max(0.02, dur - 0.03));
    if (next) ga.linearRampToValueAtTime(legato ? amp * 0.25 : 0, t + dt + dur);
    if (next && !legato) ga.setValueAtTime(0, t + next[0]);
  }
  ga.exponentialRampToValueAtTime(amp * EPS, t + end + tail);
  ga.linearRampToValueAtTime(0, t + end + tail + 0.004);
  v.vib(o.detune, t + first, t + end + tail + 0.02, vibRate, vib, 0.1, 0.25);
  v.vib(o.detune, t + first, t + end + tail + 0.02, 27, 7, 0, 0);
  return t + end + tail;
}

/** Plunger-muted trombone note with a "wah" filter sweep. */
function trombone(v, t, m, dur, { amp = 1, last = false, dest = v.out } = {}) {
  const f = mtof(m);
  const g = v.gain(0, dest);
  const lp = v.filter('lowpass', 400, 5, g);
  const pre = v.gain(0.55, lp);
  const t1 = t + dur + 0.12;
  const o1 = v.osc('sawtooth', f, t, t1, pre);
  const o2 = v.osc('brass', f * 0.5, t, t1, pre);
  o2.detune.value = 4;
  for (const o of [o1, o2]) {
    const base = o === o1 ? f : f * 0.5;
    if (last) v.fenv(o.frequency, t, [[0, base * SEMI(-0.5)], [0.07, base, 'e'], [dur - 0.35, base, 's'], [dur + 0.1, base * SEMI(-1.6), 'e']]);
    else v.fenv(o.frequency, t, [[0, base * SEMI(-0.5)], [0.07, base, 'e'], [dur - 0.06, base, 's'], [dur + 0.06, base * SEMI(-0.6), 'e']]);
  }
  if (last) {
    env(lp.frequency, t, [[0, 320], [0.2, 1500, 'e'], [dur - 0.3, 1100], [dur + 0.1, 300, 'e']]);
    const d = v.vib([o1.detune, o2.detune], t, t1, 5.2, 38, 0.15, 0.35);
    // the wobble also flutters the plunger for the "waaa-a-a-ah"
    const fw = v.gain(0, lp.frequency);
    d.connect(fw);
    fw.gain.value = 9;
    env(g.gain, t, [[0, 0], [0.05, amp], [dur - 0.4, amp * 0.9], [dur + 0.1, amp * EPS, 'e'], [dur + 0.104, 0]]);
  } else {
    env(lp.frequency, t, [[0, 300], [0.13, 1500, 'e'], [dur, 420, 'e']]);
    env(g.gain, t, [[0, 0], [0.04, amp], [dur - 0.08, amp * 0.85], [dur + 0.06, amp * EPS, 'e'], [dur + 0.064, 0]]);
  }
  // breath
  const bg = v.gain(0, dest);
  const bp = v.filter('bandpass', 1100, 1.2, bg);
  v.noise(t, t + 0.12, bp);
  perc(bg.gain, t, 0.01, 0.09, amp * 0.12);
}

function kick(v, t, amp = 1, dest = v.out) {
  const g = v.gain(0, dest);
  const o = v.osc('sine', 110, t, t + 0.2, g);
  v.fenv(o.frequency, t, [[0, 120], [0.1, 48, 'e']]);
  perc(g.gain, t, 0.002, 0.17, amp);
}

function cymbal(v, t, amp = 1, decay = 1.2, dest = v.out) {
  const g = v.gain(0, dest);
  const hp = v.filter('highpass', 5200, 0.7, g);
  const pk = v.filter('peaking', 8000, 1, hp, 4);
  v.noise(t, t + decay + 0.05, pk);
  env(g.gain, t, [[0, 0], [0.003, amp], [0.05, amp * 0.5], [decay, amp * EPS, 'e'], [decay + 0.004, 0]]);
}

function squeak(v, t, f0, f1, dur, amp, flutter = 90) {
  const g = v.gain(0);
  const o = v.osc('triangle', f0, t, t + dur + 0.02, g);
  const h = v.gain(0.22, g);
  const o2 = v.osc('sine', f0 * 2, t, t + dur + 0.02, h);
  v.fenv(o.frequency, t, [[0, f0], [dur * 0.8, f1, 'e']]);
  v.fenv(o2.frequency, t, [[0, f0 * 2], [dur * 0.8, f1 * 2, 'e']]);
  v.vib([o.detune, o2.detune], t, t + dur + 0.02, 41, flutter, 0, 0);
  env(g.gain, t, [[0, 0], [0.007, amp], [dur * 0.55, amp * 0.8], [dur, amp * EPS, 'e'], [dur + 0.004, 0]]);
}

// ---------------------------------------------------------------- cues

export const CUES = {
  select: {
    dur: 0.13, trim: 0.51, jitter: 35, desc: 'rubber squeak, pitch up',
    fn(v, t) { squeak(v, t, 950, 1750, 0.13, 1); },
  },

  deselect: {
    dur: 0.13, trim: 0.361, jitter: 35, desc: 'soft squeak, pitch down',
    fn(v, t) { squeak(v, t, 1500, 820, 0.13, 1, 60); },
  },

  hop: {
    dur: 0.2, trim: 0.361, jitter: 45, desc: 'short boing (variant 1: longer knight spring)',
    fn(v, t, o) {
      const long = o.variant === 1;
      const d = long ? 0.55 : 0.26;
      const g = v.gain(0);
      const s = v.osc('sine', 150, t, t + d + 0.02, g);
      const tg = v.gain(0.35, g);
      const tr = v.osc('triangle', 150, t, t + d + 0.02, tg);
      const f0 = long ? 120 : 150;
      for (const x of [s, tr]) v.fenv(x.frequency, t, [[0, f0], [d * 0.22, long ? 300 : 340, 'e'], [d, long ? 470 : 430, 'e']]);
      const depth = v.vib([s.detune, tr.detune], t, t + d + 0.02, long ? 11 : 17, 0, 0, 0);
      env(depth.gain, t, [[0, long ? 520 : 380], [d, 20, 'e']]);
      env(g.gain, t, [[0, 0], [0.006, 1], [d * 0.35, 0.75], [d, EPS, 'e'], [d + 0.004, 0]]);
      // spring release thump
      const th = v.gain(0);
      const k = v.osc('sine', 95, t, t + 0.06, th);
      v.fenv(k.frequency, t, [[0, 120], [0.05, 60, 'e']]);
      perc(th.gain, t, 0.002, 0.045, 0.5);
    },
  },

  land: {
    dur: 0.07, trim: 0.284, jitter: 60, desc: 'soft wooden plop',
    fn(v, t) { plop(v, t, 470, 1); },
  },

  capture: {
    dur: 0.5, trim: 0.546, jitter: 30, desc: 'cartoon chomp: crunch plus gulp',
    fn(v, t) {
      // jaw snap
      const jg = v.gain(0);
      const j = v.osc('sine', 210, t, t + 0.11, jg);
      v.fenv(j.frequency, t, [[0, 230], [0.07, 70, 'e']]);
      perc(jg.gain, t, 0.002, 0.09, 1);
      // crunch: two bands of granular noise
      for (const [fc, q, a] of [[2700, 0.9, 1], [1200, 1.2, 0.7]]) {
        const cg = v.gain(0);
        const bp = v.filter('bandpass', fc, q, cg);
        v.noise(t, t + 0.2, bp);
        const list = [];
        let tt = 0.003;
        for (let i = 0; i < 7; i++) {
          list.push([tt, a * (0.45 + 0.55 * v.rand()) * (i < 2 ? 1 : 0.8), 0.008 + v.rand() * 0.012]);
          tt += 0.016 + v.rand() * 0.012;
        }
        grains(cg.gain, t, list);
      }
      // gulp: a rising bloop and a smaller follow-up
      const lp = v.filter('lowpass', 1400, 1);
      for (const [dt, f0, f1, d, a] of [[0.24, 170, 540, 0.1, 0.9], [0.37, 260, 430, 0.06, 0.45]]) {
        const gg = v.gain(0, lp);
        const b = v.osc('sine', f0, t + dt, t + dt + d + 0.03, gg);
        v.fenv(b.frequency, t + dt, [[0, f0], [d, f1, 'e']]);
        env(gg.gain, t + dt, [[0, 0], [0.012, a], [d * 0.6, a * 0.8], [d + 0.02, a * EPS, 'e'], [d + 0.024, 0]]);
      }
    },
  },

  check: {
    dur: 0.75, trim: 0.23, jitter: 0, desc: 'diner bell ding-ding',
    fn(v, t) {
      const f0 = 1480;
      const strike = (ts, amp) => {
        for (const [ratio, a, dec] of [[1, 1, 1.0], [1.0025, 0.45, 1.05], [2.76, 0.42, 0.45], [5.4, 0.22, 0.22], [8.93, 0.1, 0.1]]) {
          const g = v.gain(0);
          v.osc('sine', f0 * ratio, ts, ts + dec + 0.02, g);
          perc(g.gain, ts, 0.0015, dec, a * amp);
        }
        const cg = v.gain(0);
        const hp = v.filter('highpass', 5000, 0.7, cg);
        v.noise(ts, ts + 0.02, hp);
        perc(cg.gain, ts, 0.0005, 0.008, 0.35 * amp);
      };
      strike(t, 1);
      strike(t + 0.16, 0.85);
    },
  },

  castle: {
    dur: 0.62, trim: 0.429, jitter: 20, desc: 'whoosh plus double plop',
    fn(v, t) {
      const pn = v.panner(-0.6);
      const wout = v.gain(1, pn || v.out);
      const bp = v.filter('bandpass', 350, 1.4, wout);
      const pre = v.gain(1, bp);
      v.noise(t, t + 0.4, pre, 'pink');
      env(bp.frequency, t, [[0, 350], [0.17, 2300, 'e'], [0.36, 700, 'e']]);
      env(wout.gain, t, [[0, 0], [0.16, 1], [0.36, EPS, 'e'], [0.364, 0]]);
      if (pn) env(pn.pan, t, [[0, -0.6], [0.36, 0.6]]);
      plop(v, t + 0.33, 500, 0.9);
      plop(v, t + 0.47, 400, 0.8);
    },
  },

  promote: {
    dur: 0.82, trim: 0.141, jitter: 0, desc: 'power-up arpeggio with a kazoo top',
    fn(v, t) {
      const lp = v.filter('lowpass', 4200, 0.7);
      const notes = [60, 64, 67, 72, 76, 79];
      notes.forEach((m, i) => {
        const ts = t + i * 0.042;
        const g = v.gain(0, lp);
        v.osc('chip', mtof(m), ts, ts + 0.13, g);
        perc(g.gain, ts, 0.003, 0.11, 0.42);
      });
      kazoo(v, t + 0.25, [[0, 72, 0.44]], { amp: 0.8, doit: 3, vib: 34 });
      kazoo(v, t + 0.262, [[0, 67, 0.43]], { amp: 0.4, detune: 10, vib: 30 });
    },
  },

  illegal: {
    dur: 0.27, trim: 0.111, jitter: 0, desc: 'bike-horn honk',
    fn(v, t) {
      const d = 0.24;
      const g = v.gain(0);
      const lp = v.filter('lowpass', 3800, 0.7, g);
      const bp = v.filter('peaking', 1150, 1.4, lp, 10);
      const hp = v.filter('highpass', 300, 0.7, bp);
      const sh = v.shaper(4, hp);
      const o = v.osc('sawtooth', 380, t, t + d + 0.02, sh);
      const o2 = v.osc('sawtooth', 380, t, t + d + 0.02, sh);
      o2.detune.value = 14;
      for (const x of [o, o2]) v.fenv(x.frequency, t, [[0, 330], [0.035, 410, 'e'], [0.17, 395, 'e'], [d, 340, 'e']]);
      env(g.gain, t, [[0, 0], [0.012, 1], [0.17, 0.85], [d, EPS, 'e'], [d + 0.004, 0]]);
    },
  },

  win: {
    dur: 2.5, trim: 0.135, jitter: 0, desc: 'kazoo fanfare',
    fn(v, t) {
      const lead = [[0, 67, 0.12], [0.15, 72, 0.12], [0.3, 76, 0.12], [0.45, 79, 0.22], [0.75, 76, 0.14], [0.92, 79, 1.36]];
      const harm = [[0, 64, 0.12], [0.15, 67, 0.12], [0.3, 72, 0.12], [0.45, 76, 0.22], [0.75, 72, 0.14], [0.92, 76, 1.36]];
      kazoo(v, t, lead, { amp: 0.75, doit: 5, vib: 30 });
      kazoo(v, t + 0.012, harm, { amp: 0.42, detune: 12, vib: 24, vibRate: 5.1, doit: 4 });
      kick(v, t, 0.6);
      kick(v, t + 0.45, 0.6);
      kick(v, t + 0.92, 0.8);
      cymbal(v, t + 0.92, 0.22, 1.4);
    },
  },

  lose: {
    dur: 2.6, trim: 0.418, jitter: 0, desc: 'sad trombone wah-wah-wah-waaah',
    fn(v, t) {
      trombone(v, t, 62, 0.42);
      trombone(v, t + 0.5, 61, 0.42);
      trombone(v, t + 1.0, 60, 0.42);
      trombone(v, t + 1.5, 59, 1.0, { last: true });
    },
  },

  draw: {
    dur: 1.25, trim: 0.497, jitter: 0, desc: 'deflated meh: descending slide whistle',
    fn(v, t) {
      const g = v.gain(0);
      const o = v.osc('pipe', 1250, t, t + 1.0, g);
      const fp = [[0, 1250], [0.12, 1500, 'e'], [0.95, 430, 'e']];
      v.fenv(o.frequency, t, fp);
      v.vib(o.detune, t, t + 1.0, 4.6, 22, 0.15, 0.2);
      env(g.gain, t, [[0, 0], [0.04, 0.9], [0.75, 0.6], [0.97, EPS, 'e'], [0.974, 0]]);
      // breath following the pitch
      const bg = v.gain(0);
      const bp = v.filter('bandpass', 1250, 9, bg);
      v.fenv(bp.frequency, t, fp);
      v.noise(t, t + 1.0, bp);
      env(bg.gain, t, [[0, 0], [0.04, 0.9], [0.75, 0.5], [0.97, EPS, 'e'], [0.974, 0]]);
      // deflating raspberry
      const dg = v.gain(0);
      const am = v.gain(0.55, dg);
      const lp = v.filter('lowpass', 1800, 2, am);
      v.noise(t + 0.92, t + 1.26, lp, 'pink');
      env(lp.frequency, t + 0.92, [[0, 1600], [0.3, 260, 'e']]);
      const lfo = v.osc('triangle', 31, t + 0.92, t + 1.26, null);
      lfo.frequency.value = 31;
      const lg = v.gain(0.45, am.gain);
      lfo.connect(lg);
      env(dg.gain, t + 0.92, [[0, 0], [0.03, 0.8], [0.3, EPS, 'e'], [0.304, 0]]);
    },
  },

  hint: {
    dur: 0.24, trim: 0.489, jitter: 40, desc: 'sniff-sniff',
    fn(v, t) {
      for (const [dt, a] of [[0, 1], [0.15, 0.85]]) {
        const ts = t + dt;
        const g = v.gain(0);
        const bp = v.filter('bandpass', 2600, 1.3, g);
        const hp = v.filter('highpass', 1200, 0.7, bp);
        v.noise(ts, ts + 0.1, hp);
        env(bp.frequency, ts, [[0, 2600], [0.08, 4300, 'e']]);
        env(g.gain, ts, [[0, 0], [0.012, a * 0.25], [0.07, a], [0.085, a * EPS, 'e'], [0.089, 0]]);
      }
    },
  },

  undo: {
    dur: 0.36, trim: 0.907, jitter: 0, desc: 'reverse whoosh',
    fn(v, t) {
      const g = v.gain(0);
      const bp = v.filter('bandpass', 500, 1.5, g);
      v.noise(t, t + 0.34, bp, 'pink');
      env(bp.frequency, t, [[0, 500], [0.31, 2700, 'e']]);
      env(g.gain, t, [[0, 0], [0.01, 0.02], [0.3, 1, 'e'], [0.322, 0]]);
      const tg = v.gain(0);
      const o = v.osc('sine', 300, t, t + 0.34, tg);
      v.fenv(o.frequency, t, [[0, 300], [0.31, 1150, 'e']]);
      env(tg.gain, t, [[0, 0], [0.01, 0.005], [0.3, 0.3, 'e'], [0.322, 0]]);
      const pg = v.gain(0);
      const p = v.osc('sine', 900, t + 0.31, t + 0.37, pg);
      v.fenv(p.frequency, t + 0.31, [[0, 900], [0.035, 480, 'e']]);
      perc(pg.gain, t + 0.31, 0.002, 0.045, 0.5);
    },
  },

  ui: {
    dur: 0.03, trim: 0.378, jitter: 30, desc: 'soft click/pop',
    fn(v, t) {
      const g = v.gain(0);
      const o = v.osc('sine', 760, t, t + 0.06, g);
      v.fenv(o.frequency, t, [[0, 760], [0.03, 380, 'e']]);
      perc(g.gain, t, 0.002, 0.045, 1);
      const cg = v.gain(0);
      const hp = v.filter('highpass', 3000, 0.7, cg);
      v.noise(t, t + 0.02, hp);
      perc(cg.gain, t, 0.0005, 0.006, 0.25);
    },
  },

  dialog: {
    dur: 0.11, trim: 1.665, jitter: 25, desc: 'paper fwip',
    fn(v, t) {
      const g = v.gain(0);
      const cr = v.gain(0, g);
      const bp = v.filter('bandpass', 1600, 0.9, cr);
      const hp = v.filter('highpass', 1700, 0.7, bp);
      v.noise(t, t + 0.18, hp);
      env(bp.frequency, t, [[0, 1600], [0.13, 5600, 'e']]);
      env(g.gain, t, [[0, 0], [0.025, 1], [0.155, EPS, 'e'], [0.159, 0]]);
      const list = [];
      for (let tt = 0; tt < 0.15; tt += 0.009 + v.rand() * 0.007) list.push([tt, 0.5 + 0.5 * v.rand(), 0.007]);
      grains(cr.gain, t, list);
    },
  },

  poke: {
    dur: 0.38, trim: 0.47, jitter: 40, desc: 'squeaky-toy squeeze',
    fn(v, t) {
      const g = v.gain(0);
      const bp = v.filter('bandpass', 2000, 1.6, g);
      const o = v.osc('chip', 1500, t, t + 0.4, bp);
      v.fenv(o.frequency, t, [[0, 1500], [0.05, 1900, 'e'], [0.17, 1820], [0.24, 1250, 's'], [0.34, 1420, 'e']]);
      v.vib(o.detune, t, t + 0.4, 63, 55, 0, 0);
      env(g.gain, t, [[0, 0], [0.018, 1], [0.15, 0.8], [0.19, EPS, 'e'], [0.24, 0, 's'], [0.26, 0.5], [0.33, 0.4], [0.37, EPS, 'e'], [0.374, 0]]);
    },
  },

  bark: {
    dur: 0.1, trim: 0.606, jitter: 50, desc: 'small dachshund yip (variant 1: yip-yip)',
    fn(v, t, o) {
      const yip = (ts, a) => {
        const g = v.gain(0);
        const sum = v.gain(1, null);
        for (const [f, q, amp] of [[1050, 3, 1], [2300, 4, 0.7], [3500, 5, 0.3]]) {
          const fg = v.gain(amp, g);
          sum.connect(v.filter('bandpass', f, q, fg));
        }
        const sh = v.shaper(3, sum);
        const s = v.osc('sawtooth', 520, ts, ts + 0.16, sh);
        v.fenv(s.frequency, ts, [[0, 520], [0.03, 840, 'e'], [0.13, 560, 'e']]);
        const ng = v.gain(0.3, sum);
        v.noise(ts, ts + 0.16, ng);
        env(g.gain, ts, [[0, 0], [0.008, a], [0.04, a * 0.8], [0.14, a * EPS, 'e'], [0.144, 0]]);
      };
      yip(t, 1);
      if (o.variant === 1) yip(t + 0.2, 0.85);
    },
  },

  squirt: {
    dur: 0.4, trim: 0.851, jitter: 40, desc: 'wet condiment squirt',
    fn(v, t) {
      // wet hiss with gurgle
      const g = v.gain(0);
      const gur = v.gain(1, g);
      const lp = v.filter('lowpass', 2400, 9, gur);
      v.noise(t, t + 0.36, lp);
      env(lp.frequency, t, [[0, 2600], [0.3, 650, 'e']]);
      env(g.gain, t, [[0, 0], [0.01, 0.6], [0.25, 0.45], [0.34, EPS, 'e'], [0.344, 0]]);
      gur.gain.setValueAtTime(1, t);
      for (let tt = 0.015; tt < 0.33; tt += 0.015) gur.gain.linearRampToValueAtTime(0.35 + 0.65 * v.rand(), t + tt);
      // sputter at the end of the bottle
      const sg = v.gain(0);
      const slp = v.filter('lowpass', 900, 1, sg);
      const s = v.osc('square', 72, t + 0.22, t + 0.4, slp);
      v.fenv(s.frequency, t + 0.22, [[0, 80], [0.14, 58, 'e']]);
      env(sg.gain, t + 0.22, [[0, 0], [0.01, 0.55], [0.15, EPS, 'e'], [0.154, 0]]);
      // bubbles
      for (const dt of [0.05, 0.13, 0.2]) {
        const bg = v.gain(0);
        const f = 480 + v.rand() * 260;
        const b = v.osc('sine', f, t + dt, t + dt + 0.05, bg);
        v.fenv(b.frequency, t + dt, [[0, f], [0.025, f * 2.2, 'e']]);
        perc(bg.gain, t + dt, 0.002, 0.03, 0.45);
      }
    },
  },

  buzz: {
    dur: 0.8, trim: 0.276, jitter: 0, desc: 'neon buzz and flicker crackle',
    fn(v, t) {
      const g = v.gain(0);
      const fl = v.gain(0, g);
      const pk = v.filter('peaking', 1800, 1, fl, 6);
      const hp = v.filter('highpass', 150, 0.7, pk);
      const sh = v.shaper(2, hp);
      const pre = v.gain(0.5, sh);
      v.osc('sawtooth', 120, t, t + 0.82, pre).detune.value = 0;
      v.osc('sawtooth', 240.5, t, t + 0.82, pre);
      env(g.gain, t, [[0, 0], [0.01, 1], [0.7, 0.85], [0.8, EPS, 'e'], [0.804, 0]]);
      // flicker: random on/off with short ramps, then steady
      const fp = fl.gain;
      fp.setValueAtTime(0, t);
      const ons = [];
      let tt = 0;
      let on = false;
      while (tt < 0.42) {
        const seg = 0.015 + v.rand() * 0.045;
        on = !on;
        const lvl = on ? 0.5 + 0.5 * v.rand() : 0.03;
        fp.linearRampToValueAtTime(lvl, t + tt + 0.002);
        if (on) ons.push(tt);
        tt += seg;
        fp.setValueAtTime(lvl, t + tt);
      }
      fp.linearRampToValueAtTime(0.8, t + tt + 0.003);
      ons.push(tt);
      // crackle at each strike
      const cg = v.gain(0);
      const bp = v.filter('bandpass', 3500, 1, cg);
      v.noise(t, t + 0.5, bp);
      grains(cg.gain, t, ons.map((x) => [x, 0.6 + 0.4 * v.rand(), 0.006]));
    },
  },

  cuckoo: {
    dur: 0.95, trim: 0.498, jitter: 0, desc: 'two-tone cuckoo',
    fn(v, t) {
      for (const dt of [0, 0.52]) {
        const ts = t + dt;
        // mechanism clack
        const cg = v.gain(0);
        const cbp = v.filter('bandpass', 1300, 5, cg);
        v.noise(ts, ts + 0.04, cbp);
        perc(cg.gain, ts, 0.001, 0.025, 0.5);
        // two pipes, a major third apart
        const g = v.gain(0);
        const o = v.osc('pipe', 659, ts + 0.01, ts + 0.45, g);
        v.fenv(o.frequency, ts + 0.01, [[0, 659], [0.19, 523, 's']]);
        env(g.gain, ts + 0.01, [[0, 0], [0.015, 1], [0.13, 0.8], [0.17, EPS, 'e'], [0.19, 0, 's'], [0.205, 0.9], [0.36, 0.7], [0.42, EPS, 'e'], [0.424, 0]]);
        const bg = v.gain(0.13, g);
        const bp = v.filter('bandpass', 659, 12, bg);
        v.fenv(bp.frequency, ts + 0.01, [[0, 659], [0.19, 523, 's']]);
        v.noise(ts + 0.01, ts + 0.45, bp);
      }
    },
  },

  rain: {
    dur: 3.0, trim: 0.698, jitter: 0, desc: 'many light plops',
    fn(v, t) {
      const N = 34;
      for (let i = 0; i < N; i++) {
        const x = (i + v.rand() * 0.9) / N;
        const dt = x * 2.85;
        const a = (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, x * 1.1))) * (0.6 + 0.4 * v.rand());
        const pn = v.panner(v.rand() * 1.6 - 0.8);
        const f = 320 + v.rand() * 600;
        const g = v.gain(0, pn || v.out);
        const o = v.osc('sine', f, t + dt, t + dt + 0.1, g);
        v.fenv(o.frequency, t + dt, [[0, f], [0.045, f * 0.5, 'e']]);
        perc(g.gain, t + dt, 0.002, 0.075, a * 0.8);
      }
    },
  },

  confetti: {
    dur: 0.55, trim: 0.354, jitter: 0, desc: 'party popper',
    fn(v, t) {
      const pg = v.gain(0);
      const hp = v.filter('highpass', 900, 0.7, pg);
      v.noise(t, t + 0.05, hp);
      perc(pg.gain, t, 0.0008, 0.035, 1);
      const tg = v.gain(0);
      const th = v.osc('sine', 170, t, t + 0.08, tg);
      v.fenv(th.frequency, t, [[0, 170], [0.06, 55, 'e']]);
      perc(tg.gain, t, 0.001, 0.06, 0.8);
      // paper flutter
      const fg = v.gain(0);
      const cr = v.gain(0, fg);
      const bp = v.filter('bandpass', 5500, 0.7, cr);
      v.noise(t + 0.02, t + 0.78, bp);
      env(fg.gain, t + 0.02, [[0, 0], [0.03, 1.1], [0.74, EPS, 'e'], [0.744, 0]]);
      const list = [];
      for (let tt = 0.02; tt < 0.75; tt += 0.012 + v.rand() * 0.02) list.push([tt, 0.3 + 0.7 * v.rand(), 0.012]);
      grains(cr.gain, t, list);
      // sparkles
      for (let i = 0; i < 9; i++) {
        const dt = 0.05 + v.rand() * 0.55;
        const f = 2400 + v.rand() * 2800;
        const sg = v.gain(0);
        v.osc('sine', f, t + dt, t + dt + 0.1, sg);
        perc(sg.gain, t + dt, 0.001, 0.08, 0.32);
      }
    },
  },

  snore: {
    dur: 1.9, trim: 0.429, jitter: 0, desc: 'soft zzz',
    fn(v, t) {
      // inhale: fluttering soft palate
      const g = v.gain(0);
      const am = v.gain(0.5, g);
      const lp = v.filter('lowpass', 620, 3, am);
      v.noise(t, t + 1.02, lp, 'pink');
      const rg = v.gain(0.35, lp);
      v.osc('sawtooth', 52, t, t + 1.02, rg);
      const lfo = v.osc('triangle', 26, t, t + 1.02, null);
      const lg = v.gain(0.5, am.gain);
      lfo.connect(lg);
      env(g.gain, t, [[0, 0], [0.75, 1], [1.0, EPS, 'e'], [1.004, 0]]);
      // exhale: a soft little whistle
      const eg = v.gain(0);
      const w = v.osc('sine', 880, t + 1.1, t + 1.9, eg);
      v.fenv(w.frequency, t + 1.1, [[0, 880], [0.7, 690, 'e']]);
      env(eg.gain, t + 1.1, [[0, 0], [0.15, 0.22], [0.76, EPS, 'e'], [0.764, 0]]);
      const bg = v.gain(0);
      const bp = v.filter('bandpass', 1000, 1, bg);
      v.noise(t + 1.1, t + 1.9, bp, 'pink');
      env(bg.gain, t + 1.1, [[0, 0], [0.2, 0.3], [0.76, EPS, 'e'], [0.764, 0]]);
    },
  },
};

export const CUE_NAMES = Object.freeze(Object.keys(CUES));

/** Target peak (dBFS) at intensity 1, before the compressor. Quiet cues sit a little lower. */
export const TARGET_PEAK_DB = Object.freeze(Object.fromEntries(CUE_NAMES.map((n) => [n,
  ['ui', 'deselect', 'dialog', 'snore', 'hint', 'land'].includes(n) ? -9 : n === 'illegal' ? -8 : -6])));
