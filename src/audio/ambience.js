// Becky Chess audio: grill-sizzle ambience. A filtered, slowly breathing noise bed plus random
// fat crackles and the odd pop. Lives on the sfx bus.
import { Voice, env, perc, rng } from './kit.js';

export function createAmbience(kit, dest) {
  const ctx = kit.ctx;
  const r = rng(0x5122);
  let bed = null; // { v, g, mod }
  let timer = null;
  let horizon = 0;
  let playing = false;

  function crackle(t, big) {
    const v = new Voice(kit, dest, { pan: r() * 1.4 - 0.7, seed: (r() * 4294967296) >>> 0 });
    const g = v.gain(0);
    const f = big ? 900 + r() * 900 : 2200 + r() * 4200;
    const bp = v.filter('bandpass', f, big ? 2.5 : 1.6, g);
    const d = big ? 0.02 + r() * 0.02 : 0.003 + r() * 0.01;
    v.noise(t, t + d + 0.02, bp);
    perc(g.gain, t, 0.0007, d, (big ? 0.2 : 0.12) * (0.4 + 0.6 * r()));
  }

  function scheduleUntil(tEnd) {
    while (horizon < tEnd) {
      // Poisson-ish: about 13 small crackles a second, a pop every couple of seconds
      horizon += -Math.log(1 - r()) / 13;
      crackle(horizon, r() < 0.06);
    }
  }

  function makeBed(t, fadeIn) {
    const v = new Voice(kit, dest, { seed: 77 });
    const g = v.gain(0);
    const mod = v.gain(1, g);
    const lp = v.filter('lowpass', 7500, 0.7, mod);
    const pk = v.filter('peaking', 4200, 0.8, lp, 3);
    const hp = v.filter('highpass', 1800, 0.7, pk);
    const src = v.noise(t, t + 3600 * 6, hp);
    // a soft low "fat bubbling" layer
    const low = v.gain(0.25, mod);
    const lbp = v.filter('bandpass', 420, 1.5, low);
    v.noise(t, t + 3600 * 6, lbp, 'pink');
    env(g.gain, t, [[0, 0], [fadeIn, 0.05]]);
    return { v, g, mod, src };
  }

  function breathe(t) {
    if (bed) bed.mod.gain.setTargetAtTime(0.65 + 0.35 * r(), t, 0.35);
  }

  let lastBreath = 0;
  function loop() {
    if (!playing) return;
    try {
      const now = ctx.currentTime;
      if (horizon < now) horizon = now;
      scheduleUntil(now + 0.2);
      if (now - lastBreath > 0.4) { breathe(now); lastBreath = now; }
    } catch { /* keep sizzling */ }
    timer = setTimeout(loop, 60);
  }

  function stopBed(t, fade) {
    if (!bed) return;
    const b = bed;
    bed = null;
    b.g.gain.cancelScheduledValues(t);
    b.g.gain.setValueAtTime(b.g.gain.value, t);
    b.g.gain.linearRampToValueAtTime(0, t + fade);
    // stop every source in the bed voice; the voice disconnects itself on ended
    for (const n of b.v.nodes) if (typeof n.stop === 'function') { try { n.stop(t + fade + 0.02); } catch { /* ignore */ } }
  }

  return {
    get playing() { return playing; },
    start() {
      if (playing) return false;
      playing = true;
      const now = ctx.currentTime;
      bed = makeBed(now, 0.6);
      horizon = now + 0.3;
      loop();
      return true;
    },
    stop() {
      if (!playing) return false;
      playing = false;
      if (timer) { clearTimeout(timer); timer = null; }
      stopBed(ctx.currentTime, 0.4);
      return true;
    },
    renderSpan(t0, t1) {
      bed = makeBed(t0, 0.4);
      for (let t = t0; t < t1; t += 0.4) breathe(t);
      horizon = t0 + 0.2;
      scheduleUntil(t1 - 0.3);
      stopBed(t1 - 0.5, 0.45);
    },
    dispose() {
      playing = false;
      if (timer) clearTimeout(timer);
      timer = null;
      if (bed) { try { stopBed(ctx.currentTime, 0.01); } catch { /* ignore */ } }
    },
  };
}
