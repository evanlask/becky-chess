// E2E: FX layer (src/render/fx).
//   npm run build:debug   (FX_HTML / E2E_HTML pick another build)
//   CDP_PORT=9334 CDP_HEADLESS=1 node tools/cdp.mjs launch
//   CDP_PORT=9334 node tools/cdp.mjs open "file://<repo>/dist/becky-chess.debug.html?debug=1&mode=2p&fxlab" --new
//   CDP_PORT=9334 node tools/cdp.mjs run tools/e2e/fx.mjs --tab becky-chess
// Asserts: no console errors, ≤ 2 programs added by FX (A/B against ?nofx), firing compiles nothing,
// ≤ 5 FX draws at peak (4 layers + the soft layer's depth-only twin for the DOF) and 0 idle, update() < 0.4 ms at peak, stats return to 0 after clear() and
// after effects finish naturally, pools never exceed capacity, promises resolve, ?nokitchen is safe.
import { pageUrl } from './_env.mjs';
const BASE = pageUrl('FX_HTML') + '?debug=1&mode=2p&fxlab'; // any build: ?fxlab installs window.fxLab

export default async function fxE2E(t) {
  const ready = async () => {
    for (let k = 0; k < 100; k++) {
      const ph = await t.eval('window.beckyChess?.status?.().phase');
      if (ph === 'ready') break;
      await t.sleep(150);
    }
    await t.sleep(1500); // shadows + priming frames
    // the live idles fire fx.gesture() every few seconds (world.js onIdleFx); mute them so particle
    // counts are deterministic, and keep the real method for the gesture tests
    await t.eval('window.__fxGesture = beckyChess.fx.gesture; beckyChess.fx.gesture = () => {}; 1');
  };
  const programs = () => t.eval('beckyChess.world.renderer.info.programs.length');
  const stats = () => t.eval('beckyChess.fx.stats()');
  const fireAll = `(() => {
    const fx = beckyChess.fx, w = beckyChess.world;
    const acts = [...w.actors.values()];
    const king = acts.find((a) => a.type === 'K' && a.color === 'w');
    const pawn = acts.find((a) => a.type === 'P' && a.color === 'b');
    fx.capture({ at: w.squarePos('e4'), attackerColor: 'w', victimType: 'P', victimColor: 'b' });
    fx.capture({ at: w.squarePos('d5'), attackerColor: 'b', victimType: 'N', victimColor: 'w' });
    fx.checkStart(king);
    fx.promote(pawn);
    fx.win('w');
    fx.draw();
    window.__dz = [fx.doze(acts[3]), fx.doze(acts[9]), fx.doze(acts[20])];
    window.__sq = 0; window.__rn = 0;
    fx.squirt('mustard').then(() => window.__sq++);
    fx.squirt('ketchup', w.squarePos('c6')).then(() => window.__sq++);
    fx.rain({ count: 48, duration: 1.5 }).then(() => window.__rn++);
    fx.smoke(2);
    return fx.stats();
  })()`;

  // ---------------------------------------------------------------- 1. program budget (A/B)
  t.log('# programs: ?nofx baseline vs FX');
  await t.reload(`${BASE}&nofx`);
  await ready();
  const pNoFx = await programs();
  await t.reload(BASE);
  await ready();
  const pBoot = await programs();
  await t.eval('beckyChess.fx.resetPeak()');
  const s0 = await t.eval(fireAll);
  t.assert(s0.particles > 100, `every effect fired (${s0.particles} particles)`);
  await t.sleep(900);
  await t.shot('.shots/fx-e2e-all.png', 1400);
  await t.sleep(1600);
  await t.eval('beckyChess.fx.checkStop(); window.__dz[0].stop(); beckyChess.fx.wakeAll()');
  const pAfter = await programs();
  t.log(`    programs: nofx ${pNoFx}, fx boot ${pBoot}, after all effects ${pAfter}`);
  t.assert(pAfter - pNoFx <= 2, `FX adds ≤ 2 programs (${pAfter - pNoFx})`);
  t.assert(pAfter === pBoot, `firing effects compiles nothing (boot ${pBoot} → ${pAfter})`);

  // ---------------------------------------------------------------- 2. natural finish + promises
  t.log('# effects finish naturally');
  await t.eval('beckyChess.fx.smoke(0)');
  let s = null;
  for (let k = 0; k < 60; k++) {
    s = await stats();
    if (s.particles === 0 && s.raindogs === 0 && s.smoke === 0) break;
    await t.sleep(250);
  }
  t.assert(s.particles === 0 && s.raindogs === 0, `stats back to 0 naturally (${JSON.stringify(s)})`);
  t.assert((await t.eval('window.__sq')) === 2, 'both squirt() promises resolved');
  t.assert((await t.eval('window.__rn')) === 1, 'rain() promise resolved');
  await t.sleep(100);
  s = await stats();
  t.assert(s.draws === 0, `0 FX draws when idle (${s.draws})`);

  // ---------------------------------------------------------------- 2b. idle gestures + squirt:start
  t.log('# gesture(name, actor, socket)');
  const pG0 = await programs();
  const g = await t.eval(`(() => {
    const fx = beckyChess.fx, w = beckyChess.world;
    fx.setQuality('footlong'); // worst case for the ≤ 12 particle budget
    const acts = [...w.actors.values()];
    const of = (type) => acts.find((a) => a.type === type && a.color === 'w');
    const out = {};
    for (const [name, type, socket] of [['squirt', 'R', 'top'], ['sizzle', 'B', 'hand_R'], ['kiss', 'Q', 'mouth'], ['bonk', 'K', 'hand_R'], ['wave', 'P', 'top'], ['nope', 'N', 'chest']]) {
      fx.clear();
      fx.update(0);
      const before = fx.stats().particles;
      window.__fxGesture(name, of(type), socket);
      out[name] = fx.stats().particles - before;
    }
    window.__fxGesture('kiss', null, 'mouth'); // no actor: no-op
    fx.setQuality('regular');
    return out;
  })()`);
  t.log('    particles per gesture (footlong):', JSON.stringify(g));
  for (const name of ['squirt', 'sizzle', 'kiss', 'bonk']) t.assert(g[name] >= 1 && g[name] <= 12, `gesture '${name}' spawns 1–12 particles (${g[name]})`);
  t.assert(g.wave === 0 && g.nope === 0, 'unknown gestures are no-ops');
  await t.sleep(1600);
  t.assert((await programs()) === pG0, 'gestures compile nothing');
  s = await stats();
  t.assert(s.particles === 0, `gesture particles finish naturally (${s.particles})`);

  t.log("# onEvent('squirt:start')");
  const ev = await t.eval(`(async () => {
    const c = beckyChess.controller, fx = beckyChess.fx;
    const prev = c.onFx;
    const seen = [];
    c.onFx = function (name, info) { if (name === 'squirt:start') seen.push(info.team); return prev?.call(this, name, info); };
    fx.squirt('mustard'); fx.squirt('ketchup');
    const direct = seen.length;
    fx.win('b');
    await new Promise((r) => setTimeout(r, 2300));
    c.onFx = prev;
    fx.clear();
    return { direct, all: seen };
  })()`);
  t.log('    squirt:start teams:', JSON.stringify(ev.all));
  t.assert(ev.direct === 2 && ev.all[0] === 'mustard' && ev.all[1] === 'ketchup', 'squirt() emits squirt:start {team} synchronously');
  t.assert(ev.all.length === 5, `win() emits squirt:start for its 3 internal squirts (${ev.all.length - 2})`);

  // ---------------------------------------------------------------- 3. peak: draws + update time
  t.log('# peak load');
  await t.eval('beckyChess.fx.setQuality("regular"); beckyChess.fx.smoke(1); fxLab.stress()');
  await t.sleep(2300);
  const peak = await t.eval(`(() => {
    const fx = beckyChess.fx;
    const st = fx.stats();
    // tight-loop bench at this load: tiny dt so the scene barely advances; timer resolution is coarse,
    // so time many calls together
    const N = 300, t0 = performance.now();
    for (let k = 0; k < N; k++) fx.update(1 / 2000);
    const avg = (performance.now() - t0) / N;
    return { ...st, bench: avg };
  })()`);
  await t.sleep(50);
  const peakDraws = (await stats()).draws;
  t.log(`    peak: ${peak.particles} particles, ${peak.raindogs} raindogs, draws ${peakDraws}, update ${peak.bench.toFixed(3)} ms/frame`);
  t.assert(peak.particles >= 550 && peak.raindogs >= 40, `stress reached ~peak load (${peak.particles} particles, ${peak.raindogs} raindogs)`);
  t.assert(peakDraws <= 5, `≤ 5 FX draws at peak, incl. the soft layer's depth twin (${peakDraws})`);
  t.assert(peak.bench < 0.4, `update() < 0.4 ms at peak (${peak.bench.toFixed(3)} ms)`);
  await t.shot('.shots/fx-e2e-peak.png', 1400);

  // ---------------------------------------------------------------- 4. clear()
  t.log('# clear()');
  await t.eval('beckyChess.fx.clear()');
  await t.sleep(60);
  s = await stats();
  t.assert(s.particles === 0 && s.raindogs === 0, `clear() → 0 particles, 0 raindogs (${s.particles}, ${s.raindogs}; smoke kept ${s.smoke})`);

  // ---------------------------------------------------------------- 5. pools stay bounded
  t.log('# overlap / pool bounds');
  const spawned = await t.eval('(() => { const o = []; for (let k = 0; k < 8; k++) { beckyChess.fx.win(k % 2 ? "w" : "b"); fxLab.capture(); beckyChess.fx.rain({ count: 60, duration: 1 }); o.push(beckyChess.fx.stats().raindogs); } return o; })()');
  t.log('    raindogs after each rain():', JSON.stringify(spawned));
  let maxP = 0, maxD = 0;
  for (let k = 0; k < 12; k++) {
    await t.sleep(150);
    s = await stats();
    maxP = Math.max(maxP, s.particles + s.smoke);
    maxD = Math.max(maxD, s.raindogs);
  }
  t.assert(maxP <= 1280 && maxD <= 128, `pools capped (particles ≤ ${maxP}/1280, raindogs ≤ ${maxD}/128)`); // N = 1280 in fx/index.js since the r2 squirt streams
  await t.eval('beckyChess.fx.clear()');

  // ---------------------------------------------------------------- 6. reduced + quality
  t.log('# reduced motion + quality');
  const cnt = (q, red) => t.eval(`(() => { const fx = beckyChess.fx; fx.clear(); fx.setQuality('${q}'); fx.setReduced(${red}); fx.win('w'); fx.update(0); const n = fx.stats().particles; fx.clear(); fx.setReduced(false); fx.setQuality('regular'); return n; })()`);
  const nReg = await cnt('regular', false), nLite = await cnt('lite', false), nFoot = await cnt('footlong', false), nRed = await cnt('regular', true);
  t.log(`    win() burst: regular ${nReg}, lite ${nLite}, footlong ${nFoot}, reduced ${nRed}`);
  t.assert(nLite < nReg && nFoot > nReg && nRed < nReg * 0.55, 'quality tiers and reduced motion scale counts');
  await t.eval('beckyChess.fx.setReduced(true); fxLab.rain(); fxLab.capture(); fxLab.promote()');
  await t.sleep(1600);
  await t.shot('.shots/fx-e2e-reduced.png', 1400);
  await t.eval('beckyChess.fx.setReduced(false); beckyChess.fx.clear()');

  // ---------------------------------------------------------------- 7. no kitchen
  t.log('# ?nokitchen');
  await t.reload(`${BASE}&nokitchen`);
  await ready();
  await t.eval(fireAll);
  await t.sleep(1200);
  await t.shot('.shots/fx-e2e-nokitchen.png', 1400);
  await t.eval('beckyChess.fx.clear()');
  s = await stats();
  t.assert(s.particles === 0, 'nokitchen: effects ran and cleared');
}
