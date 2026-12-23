// E2E for the per-type idles and reactions (src/pieces/idles.js).
// Run: npm run e2e -- --only idles
// Env: IDLE_HTML (default E2E_HTML, else dist/becky-chess.debug.html), SHOTS=0 to skip screenshots.
// Checks: every type (P N B R Q K + the corndog C) x every cue (+ hops, drags, moods, reduced motion)
// runs with no console errors and no NaN / runaway bone values; springs are stable at dt 1/240..1/20;
// parts stay near their square; runIdle across 32 pieces costs <= 0.15 ms per frame.
import { pageUrl, loaded, until } from './_env.mjs';
const BASE = pageUrl('IDLE_HTML') + '?debug=1&mode=2p';
const PART = process.env.IDLE_PART || 'all'; // 1 = boot..doze/wake, 2 = boot + check/illegal..cost (the runner runs both in parallel)
const OLD_CUES = ['capture', 'castle', 'promote', 'poke', 'spin', 'cheer'];
const NEW_CUES = ['select', 'deselect', 'threatened', 'check', 'illegal', 'hint', 'gameStart', 'defeat', 'wake'];
const CUES = [...OLD_CUES, ...NEW_CUES];

// page-side helpers (installed once per page load)
const HELPERS = `(() => {
  const B = window.beckyChess, W = B.world;
  window.__ie = {
    /** Max |angle| (rad) any part bone is away from rest, plus NaN / scale sanity, over the given actors. */
    audit(list = [...W.allActors()]) {
      let nan = 0, maxAng = 0, maxScale = 0, worst = '';
      for (const a of list) for (const [n, b] of Object.entries(a.bones)) {
        const q = b.quaternion, s = b.scale, p = b.position;
        const vals = [q.x, q.y, q.z, q.w, s.x, s.y, s.z, p.x, p.y, p.z];
        if (vals.some((v) => !Number.isFinite(v))) { nan++; worst = a.type + ':' + n + ' NaN'; continue; }
        if (n === 'root' || n === 'body') continue;
        const r = b.userData.rest;
        const ang = 2 * Math.acos(Math.min(1, Math.abs(r.q.clone().invert().multiply(q).w)));
        const sc = Math.max(Math.abs(s.x / r.s.x - 1), Math.abs(s.y / r.s.y - 1), Math.abs(s.z / r.s.z - 1));
        // the topknot and the rook cap do full twirls (a turn of 2π is the rest pose again): skip them
        if (ang > maxAng && n !== 'knot' && n !== 'cap') { maxAng = ang; worst = a.type + ':' + n; }
        if (sc > maxScale) maxScale = sc;
      }
      return { nan, maxAng: +maxAng.toFixed(3), maxScale: +maxScale.toFixed(3), worst };
    },
    /** Horizontal reach of every socket from the actor's home, max over the actors (piece-scale units). */
    reach(list = [...W.actors.values()]) {
      let m = 0, who = '';
      const v = W.camera.position.clone();
      for (const a of list) for (const [n, s] of Object.entries(a.sockets || {})) {
        s.getWorldPosition(v);
        const d = Math.hypot(v.x - a.object.position.x, v.z - a.object.position.z) / (a.object.scale.x || 1);
        if (d > m) { m = d; who = a.type + ':' + n; }
      }
      return { reach: +m.toFixed(3), who };
    },
    /** Every board actor: cue + a hop, the way the world fires them. */
    cueAll(name) {
      for (const [sq, a] of W.actors) {
        const home = W.squarePos(sq);
        if (name === 'capture') a.hopTo(home, { height: 0.4, onLand: () => a.cue('capture') });
        else if (name === 'cheer') { a.cue('cheer'); a.hopTo(home, { height: 0.6, delay: Math.random() * 0.3, duration: 0.38 }).then(() => a.hopTo(home, { height: 0.35, duration: 0.32 })); }
        else if (name === 'spin') { a.cue('spin'); a.hopTo(home, { height: 0.32, duration: 0.34, spin: Math.PI * 2 }); }
        else if (name === 'promote') { a.cue('promote'); a.popIn({ duration: 0.5 }); }
        else if (name === 'castle') { a.cue('castle'); a.hopTo(home, { height: 1.0, delay: 0.1 }); }
        else if (name === 'select') { a.cue('select'); a.lift = 0.12; setTimeout(() => { a.lift = 0; }, 700); }
        else if (name === 'threatened') { a.cue('threatened'); a.tremble = 0.6; setTimeout(() => { a.tremble = 0; }, 900); }
        else if (name === 'check') { a.cue('check'); a.shake = 1; }
        else if (name === 'wake') { a.doze = 0; a.cue('wake'); }
        else a.cue(name);
      }
    },
    /** Synthetic benchmark: runIdle over the 32 board actors for n frames (busy=true: all mid-cue, in the air). */
    bench(n = 3000, busy = false) {
      const { runIdle } = window.__beckyIdles;
      const list = [...W.actors.values()];
      const c = { t: 0, dt: 1 / 60, ph: 0, air: 0, squash: 0, landed: false, launched: false, hopping: false, tumbling: false, cue: null };
      const run = (frames) => {
        for (let f = 0; f < frames; f++) {
          c.t += c.dt;
          const k = f % 90;
          for (let i = 0; i < list.length; i++) {
            const a = list[i];
            c.ph = a.phase;
            c.air = busy ? Math.max(0, Math.sin(k / 90 * Math.PI * 2)) : 0;
            c.hopping = busy && c.air > 0;
            c.squash = busy ? Math.sin(k * 0.2) * 0.3 : 0;
            c.landed = busy && k === 45;
            c.launched = busy && k === 0;
            c.cue = busy && k === 0 ? ['capture', 'castle', 'promote', 'poke', 'spin', 'cheer'][(f / 90 + i) % 6 | 0] : null;
            runIdle(a, c);
          }
        }
      };
      run(300); // warm-up (JIT)
      const t0 = performance.now();
      run(n);
      return (performance.now() - t0) / n;
    },
    /** Drive runIdle directly with a fixed dt (stability), including hops, landings and cues. */
    stress(dt, seconds = 6) {
      const { runIdle } = window.__beckyIdles;
      const list = [...W.actors.values()];
      const c = { t: 1000, dt, ph: 0, air: 0, squash: 0, landed: false, launched: false, hopping: false, tumbling: false, cue: null };
      const frames = Math.round(seconds / dt);
      for (let f = 0; f < frames; f++) {
        c.t += dt;
        const u = (c.t % 1.5) / 0.6; // hop every 1.5 s, 0.6 s flight
        const air = u < 1 ? Math.sin(u * Math.PI) : 0;
        const prev = c.air;
        for (const a of list) {
          c.ph = a.phase;
          c.air = air;
          c.hopping = air > 0;
          c.launched = prev === 0 && air > 0;
          c.landed = prev > 0 && air === 0;
          c.squash = air > 0 ? 0.35 * air - 0.1 : 0;
          c.cue = c.landed ? CUES[(f + list.indexOf(a)) % CUES.length] : null;
          runIdle(a, c);
        }
      }
      return this.audit(list);
    },
  };
  const CUES = ${JSON.stringify(CUES)};
  return true;
})()`;

export default async function idles(t) {
  const shots = process.env.SHOTS !== '0';
  const wait = (ms) => t.sleep(ms);
  const audit = async (label, limitAng = 1.2) => { // calm: beats reach ~0.95 rad (king's scepter flourish)
    const r = await t.eval('__ie.audit()');
    t.assert(r.nan === 0 && (await t.eval('window.__beckyIdles.stats.resets')) === 0, `${label}: no NaN bones, no spring resets`);
    t.assert(r.maxAng < limitAng && r.maxScale < 0.6, `${label}: bones stay in range (max ${r.maxAng} rad at ${r.worst}, scale ${r.maxScale})`);
    return r;
  };

  t.log('# Boot a 2-player game');
  await t.reload(BASE);
  await loaded(t, 3000);
  t.assert(await t.eval('!!window.__beckyIdles && beckyChess.world.actors.size === 32'), '32 actors and the idle debug handle');
  await t.eval(HELPERS);
  t.assert(await t.eval(`[...beckyChess.world.actors.values()].every((a) => window.__beckyIdles.IDLES[a.type])`), 'every board type has its own idle (no generic fallback)');

  part1: { if (PART === '2') break part1; // IDLE_PART=2 skips to the check/illegal section
  t.log('# Calm idle across the board');
  await wait(4000);
  await audit('idle');
  const beatsSeen = await t.eval(`[...beckyChess.world.actors.values()].filter((a) => a.idle.lastBeat >= 0).length`);
  t.log(`  ${beatsSeen}/32 actors have played a personality beat so far`);
  if (shots) await t.shot('.shots/idle-e2e-board.png', 1400);

  t.log('# Every cue on every board piece');
  for (const cue of CUES) {
    await t.eval(`__ie.cueAll('${cue}')`);
    await wait(cue === 'cheer' ? 600 : 450);
    await audit(`${cue} (mid)`, 2.9);
    const reach = await t.eval('__ie.reach()');
    if (cue === 'cheer' && shots) await t.shot('.shots/idle-e2e-cheer.png', 1400);
    await wait(cue === 'cheer' ? 2400 : 1700);
    await audit(`${cue} (after)`);
    t.log(`  ${cue}: socket reach ${reach.reach} (${reach.who})`);
    t.assert(reach.reach < 0.62, `${cue}: parts stay over the square (reach ${reach.reach} at ${reach.who})`);
  }

  t.log('# Defeat (held sulk), then gameStart clears it');
  await t.eval(`(() => { const W = beckyChess.world; for (const a of W.actors.values()) if (a.color === 'b') a.cue('defeat'); W.actors.get('e8').topple = 1; })()`);
  await wait(1600);
  await audit('defeat (held)', 2.2);
  t.assert(await t.eval(`[...beckyChess.world.actors.values()].filter((a) => a.color === 'b').every((a) => a.idle.def && (a.idle.m.dfw > 0.9 || a.type === 'K'))`), 'losing side holds the defeat pose');
  t.assert(await t.eval(`beckyChess.world.actors.get('e8').idle.m.dfw < 0.05`), 'the toppled king skips the sulk (topple owns it)');
  if (shots) await t.shot('.shots/idle-e2e-defeat.png', 1400);
  await t.eval(`(() => { const W = beckyChess.world; W.resetMoods(); for (const a of W.actors.values()) a.cue('gameStart'); })()`);
  await wait(500);
  if (shots) await t.shot('.shots/idle-e2e-gamestart.png', 1400);
  await wait(2200);
  t.assert(await t.eval(`[...beckyChess.world.actors.values()].every((a) => !a.idle.def && a.idle.m.dfw < 0.02)`), 'gameStart clears the sulk');
  await audit('after gameStart');

  t.log('# Doze, then wake');
  await t.eval(`(() => { for (const a of beckyChess.world.actors.values()) a.doze = 1; })()`);
  await wait(3000);
  await audit('dozing', 1.2);
  t.assert(await t.eval(`[...beckyChess.world.actors.values()].every((a) => a.idle.m.dz > 0.8 && a.idle.beat < 0)`), 'everyone dozes, no personality beats');
  if (shots) await t.shot('.shots/idle-e2e-doze.png', 1400);
  await t.eval(`(() => { for (const a of beckyChess.world.actors.values()) { a.doze = 0; a.cue('wake'); } })()`);
  await wait(250);
  await audit('waking (mid)', 2.2);
  if (shots) await t.shot('.shots/idle-e2e-wake.png', 1400);
  await wait(1800);
  await audit('awake again');
  // the blend runs on frame time: on a loaded machine frames drop, so allow a little more wall time
  t.assert(await until(t, `[...beckyChess.world.actors.values()].every((a) => a.idle.m.dz < 0.02)`, 2500), 'wake blends the doze out');

  } // end of part 1
  if (PART === '1') return;
  t.log('# Check, illegal on the default camera');
  await t.eval(`(() => { const W = beckyChess.world; for (const a of W.actors.values()) { a.cue('illegal'); } const k = W.actors.get('e1'); k.shake = 1; k.cue('check'); const k8 = W.actors.get('e8'); k8.shake = 1; k8.cue('check'); })()`);
  await wait(280);
  if (shots) await t.shot('.shots/idle-e2e-illegal-check.png', 1400);
  await wait(1800);
  await audit('after check/illegal');

  t.log('# Calm-only cues are ignored mid-hop');
  await t.eval(`(() => { const a = beckyChess.world.actors.get('b1'); a.hopTo(a.home.clone(), { height: 0.5 }); setTimeout(() => a.cue('illegal'), 250); })()`);
  await wait(320);
  t.assert(await t.eval(`beckyChess.world.actors.get('b1').idle.cue !== 'illegal'`), "'illegal' while hopping is ignored");
  await wait(800);

  t.log('# Moods: check shake, threatened, draw slump, toppled king, selection lift, drag');
  await t.eval(`(() => { const W = beckyChess.world; W.setCheck && W.setCheck('e1'); const k = W.actors.get('e1'); k.shake = 1;
    for (const sq of ['d8', 'g8', 'c8', 'a8', 'h7']) W.actors.get(sq).tremble = 0.6; W.slumpAll(true);
    W.actors.get('e8').topple = 1; W.actors.get('g1').lift = 0.12; W.actors.get('d1').lift = 0.12; })()`);
  await wait(1500);
  await audit('moods', 2.2);
  if (shots) await t.shot('.shots/idle-e2e-moods.png', 1400);
  await t.eval(`(() => { const W = beckyChess.world; W.resetMoods(); for (const a of W.actors.values()) a.lift = 0; })()`);
  // drag: move pieces around by hand (the world positions dragged actors directly)
  await t.eval(`(() => { const W = beckyChess.world; window.__drag = 0; const list = ['g1', 'd1', 'c1', 'h1', 'e1', 'e2'].map((s) => W.actors.get(s));
    for (const a of list) a.dragging = true;
    const id = setInterval(() => { window.__drag += 1; for (const a of list) { a.object.position.x = a.home.x + Math.sin(window.__drag * 0.25) * 0.8; a.object.position.y = a.home.y + 0.3; } if (window.__drag > 90) { clearInterval(id); for (const a of list) { a.dragging = false; a.object.position.copy(a.home); } } }, 16); })()`);
  await wait(800);
  await audit('drag (mid)', 1.4);
  await wait(1400);
  await audit('drag (after)');

  t.log('# Real moves: knight (spin hop), capture, castle');
  for (const mv of ['g1f3', 'd7d5', 'e2e4', 'd5e4', 'f1c4', 'b8c6']) {
    await t.eval(`beckyChess.move('${mv}')`);
    await t.eval('beckyChess.waitIdle(8000)');
  }
  await t.eval(`beckyChess.move('e1g1')`);
  await wait(400);
  await audit('castling (mid)', 2.9);
  await t.eval('beckyChess.waitIdle(8000)');
  await wait(1500);
  await audit('after real moves');

  t.log('# Reduced motion');
  await t.eval(`beckyChess.world.setSpeed(beckyChess.world.speed, true)`);
  for (const cue of CUES) await t.eval(`__ie.cueAll('${cue}')`);
  await wait(1500);
  await audit('reduced (mid)', 1.6);
  await wait(2000);
  await audit('reduced (after)', 0.5);
  await t.eval(`beckyChess.world.setSpeed(beckyChess.world.speed, false)`);

  t.log('# Spring stability at dt = 1/240, 1/60, 1/20 (direct runIdle)');
  for (const dt of [1 / 240, 1 / 60, 1 / 20]) {
    const r = await t.eval(`__ie.stress(${dt}, 6)`);
    t.assert(r.nan === 0 && r.maxAng < 2.9 && r.maxScale < 0.6, `dt=${dt.toFixed(4)}: stable (max ${r.maxAng} rad at ${r.worst}, scale ${r.maxScale})`);
  }

  t.log('# Corn dog (type C) and the Meet the Dogs close-ups');
  await t.eval(`(() => { const W = beckyChess.world; const a = W.spawn('C', 'w'); a.place(W.squarePos('e4').clone(), 1); a.slot = 'board'; W.actors.set('e4', a); window.__corn = a; })()`);
  for (const cue of CUES) {
    await t.eval(`(() => { const a = window.__corn; a.cue('${cue}'); a.hopTo(a.home.clone(), { height: 0.4 }); })()`);
    await wait(700);
    const r = await t.eval('__ie.audit([window.__corn])');
    t.assert(r.nan === 0, `corndog ${cue}: no NaN`);
  }
  const cornQ = await t.eval(`(() => { const q = window.__corn.bones.body.quaternion; return [q.x, q.y, q.z, q.w].every(Number.isFinite); })()`);
  t.assert(cornQ, 'corndog body quaternion finite');
  await t.eval(`(() => { const W = beckyChess.world; const a = window.__corn; W.actors.delete('e4'); a.dispose(W.scene); })()`);

  t.log('# Corn Dog Mode: chess types wearing the corndog model (actor.model = "C")');
  const corn = await t.eval(`(() => { const W = beckyChess.world; const was = W.cornDog;
    W.cornDog = true; // spawn-time flag only (setCornDog would re-dress the whole board)
    window.__cornCast = ['K', 'Q', 'N', 'P'].map((T, i) => { const a = W.spawn(T, 'w'); a.place(W.squarePos(['a4', 'b5', 'g5', 'h4'][i]).clone(), 1); a.slot = 'board'; W.actors.set(['a4', 'b5', 'g5', 'h4'][i], a); return a; });
    W.cornDog = was;
    return window.__cornCast.map((a) => (a.model ?? '?') + a.type).join(' '); })()`);
  t.log(`  corn-dog cast: ${corn} (model+type; '?' means actor.model isn't wired yet)`);
  for (const cue of CUES) {
    await t.eval(`(() => { for (const a of window.__cornCast) { if ('${cue}' === 'check') a.shake = 1; a.cue('${cue}'); } })()`);
    await wait(250);
  }
  await t.eval(`(() => { for (const a of window.__cornCast) a.doze = 1; })()`);
  await wait(1800);
  await t.eval(`(() => { for (const a of window.__cornCast) { a.doze = 0; a.cue('wake'); } })()`);
  await wait(600);
  const cr = await t.eval('__ie.audit(window.__cornCast)');
  t.assert(cr.nan === 0 && (await t.eval('window.__beckyIdles.stats.resets')) === 0, 'corn-dog cast: every cue + doze/wake run clean');
  if (await t.eval(`window.__cornCast.every((a) => a.model === 'C')`)) {
    t.assert(await t.eval(`window.__cornCast.every((a) => Object.keys(a.bones).every((n) => n === 'root' || n === 'body'))`), 'corn-dog cast is rigged as the corndog');
  }
  await t.eval(`(() => { const W = beckyChess.world; for (const [i, a] of window.__cornCast.entries()) { W.actors.delete(['a4', 'b5', 'g5', 'h4'][i]); a.dispose(W.scene); } })()`);

  await t.eval(`beckyChess.openScreen('meet', 'K', 'w')`);
  await wait(700);
  for (const T of ['K', 'Q', 'B', 'N', 'R', 'P']) {
    await t.eval(`(() => { const s = beckyChess.showcase; s.setPiece('${T}', 'b'); })()`);
    await wait(600);
    for (let i = 0; i < 3; i++) { await t.eval('beckyChess.showcase.poke()'); await wait(450); }
    const r = await t.eval(`__ie.audit([beckyChess.showcase.current])`);
    t.assert(r.nan === 0, `meet ${T}: pokes run clean`);
  }
  if (shots) await t.shot('.shots/idle-e2e-meet.png', 1400);
  await t.eval('beckyChess.back()');
  await wait(400);

  t.log('# Cost: runIdle across the 32 board pieces');
  await t.eval(`(() => { const W = beckyChess.world; if (W.cornDog && W.setCornDog) W.setCornDog(false); W.cornDog = false; })()`);
  await t.eval(`beckyChess.newGame({ animate: false })`);
  await wait(1500);
  await t.eval(HELPERS);
  const calm = await t.eval('__ie.bench(4000, false)');
  const busy = await t.eval('__ie.bench(4000, true)');
  t.log(`  calm: ${(calm * 1000).toFixed(1)} µs/frame, busy (all mid-cue + hopping): ${(busy * 1000).toFixed(1)} µs/frame`);
  t.assert(calm <= 0.15 && busy <= 0.15, `runIdle x32 <= 0.15 ms/frame (calm ${calm.toFixed(4)}, busy ${busy.toFixed(4)})`);
}
