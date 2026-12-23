// Virtual clock for frame-exact capture. Injected with Page.addScriptToEvaluateOnNewDocument so it
// runs before the game boots. Until __V.manual() is called the clock follows real time (the game
// loads normally); after that, time only moves when the renderer calls __V.step(ms):
//   performance.now / Date.now / setTimeout / setInterval / requestAnimationFrame are all virtual,
//   CSS animations + transitions (document.getAnimations) are paused and seeked to virtual time,
//   Math.random is a seeded PRNG (so the same storyboard renders the same trailer).
(() => {
  if (window.__V) return;
  const realNow = performance.now.bind(performance);
  const realSetTimeout = window.setTimeout.bind(window);
  const realDateNow = Date.now;
  const epoch = realDateNow();
  const t0 = realNow();
  const timers = new Map(); // id -> { due, fn, args, every }
  let rafs = new Map();
  let nextId = 1;
  let manual = false;
  let t = 0; // virtual ms

  // seeded PRNG (mulberry32)
  let seed = 0x5eed1e;
  const rand = () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  Math.random = rand;

  const vnow = () => (manual ? t : (t = realNow() - t0));
  performance.now = vnow;
  Date.now = () => Math.floor(epoch + vnow());

  const addTimer = (fn, ms, args, every) => {
    const id = nextId++;
    const d = Math.max(0, Number(ms) || 0);
    timers.set(id, { due: vnow() + (every ? Math.max(1, d) : d), fn, args, every: every ? Math.max(1, d) : 0 });
    if (!manual) pumpSoon();
    return id;
  };
  window.setTimeout = (fn, ms, ...args) => addTimer(fn, ms, args, false);
  window.setInterval = (fn, ms, ...args) => addTimer(fn, ms, args, true);
  window.clearTimeout = window.clearInterval = (id) => { timers.delete(id); };
  window.requestAnimationFrame = (fn) => { const id = nextId++; rafs.set(id, fn); if (!manual) pumpSoon(); return id; };
  window.cancelAnimationFrame = (id) => { rafs.delete(id); };

  const call = (fn, args) => {
    try { if (typeof fn === 'function') fn(...args); } catch (e) { console.error('[vclock]', e); }
  };
  function fireTimers(until) {
    for (let guard = 0; guard < 10000; guard++) {
      let best = null, bid = 0;
      for (const [id, tm] of timers) if (tm.due <= until && (!best || tm.due < best.due)) { best = tm; bid = id; }
      if (!best) break;
      if (manual) t = Math.max(t, best.due);
      if (best.every) best.due += best.every; else timers.delete(bid);
      call(best.fn, best.args);
    }
  }
  function fireRafs() {
    const list = rafs;
    rafs = new Map();
    const now = vnow();
    for (const fn of list.values()) call(fn, [now]);
  }

  // auto mode: a real 4 ms pump stands in for the browser's own timers and frames
  let pumping = false;
  let lastRaf = 0;
  function pumpSoon() {
    if (pumping || manual) return;
    pumping = true;
    realSetTimeout(() => {
      pumping = false;
      if (manual) return;
      fireTimers(vnow());
      if (rafs.size && vnow() - lastRaf >= 15) { lastRaf = vnow(); fireRafs(); }
      if (timers.size || rafs.size) pumpSoon();
    }, 4);
  }

  // CSS animations follow the virtual clock once manual
  const anims = new WeakMap();
  function seekAnimations() {
    let list = [];
    try { list = document.getAnimations(); } catch { return; }
    for (const a of list) {
      let s = anims.get(a);
      if (s === undefined) { s = t - Math.min(Number(a.currentTime) || 0, 50); anims.set(a, s); }
      try { if (a.playState !== 'paused') a.pause(); a.currentTime = t - s; } catch { /* ignore */ }
    }
  }

  const macrotask = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

  window.__V = {
    get t() { return vnow(); },
    get manual() { return manual; },
    seed(s) { seed = s >>> 0; },
    /** Freeze time here; from now on only step() moves it. */
    manual() { vnow(); manual = true; seekAnimations(); return t; },
    /** Advance `ms` virtual milliseconds: timers in order, then one animation frame. */
    async step(ms = 1000 / 60) {
      const end = t + ms;
      fireTimers(end);
      t = end;
      await macrotask(); // let promise chains from the timers settle
      fireTimers(end);
      fireRafs();
      await macrotask();
      seekAnimations();
      return t;
    },
    /** Let real async work (fetches, decodes) finish without moving virtual time. */
    settle: async (n = 3) => { for (let i = 0; i < n; i++) await macrotask(); },
    pending: () => ({ timers: timers.size, rafs: rafs.size }),
  };
})();
