// E2E: the FX layer wired into real play: capture burst, check sweat, promotion, win show, draw puff,
// idle doze + wake, the BECKY rain egg, and a bottle squirt from a prop click. Mid-effect screenshots.
// Run: npm run e2e -- --only fxgame
import { pageUrl, until, loaded } from './_env.mjs';
const BASE = pageUrl() + '?debug=1&mode=2p&doze=4';

export default async function fxgame(t) {
  const st = () => t.eval('beckyChess.fx.stats()');
  const idle = (ms = 10000) => t.eval(`beckyChess.waitIdle(${ms})`);
  const fire = (uci) => t.eval(`(beckyChess.move('${uci}'), true)`); // don't wait for the animation
  await t.reload(BASE);
  await loaded(t, 2600);
  await idle();
  const p0 = (await t.eval('beckyChess.renderInfo()')).programs;
  t.log('programs at start', p0);

  t.log('# capture burst (exd5)');
  for (const m of ['e2e4', 'd7d5']) { await t.eval(`beckyChess.move('${m}')`); await idle(); }
  await t.sleep(300);
  await fire('e4d5');
  await t.sleep(620);
  let s = await st();
  t.assert(s.particles > 10, `capture spawned particles (${s.particles})`);
  await t.shot('.shots/fxg-capture.png', 1400);
  await idle();

  t.log('# check sweat (Qxd5 Nc3 Qe5+)');
  for (const m of ['d8d5', 'b1c3']) { await t.eval(`beckyChess.move('${m}')`); await idle(); }
  await t.eval(`beckyChess.move('d5e5')`);
  await idle();
  await t.sleep(900);
  s = await st();
  t.assert(s.particles > 0, `king sweats in check (${s.particles} particles)`);
  await t.shot('.shots/fxg-check.png', 1400);
  await t.eval(`beckyChess.move('f1e2')`);
  await idle();
  await t.sleep(1600);
  t.assert(!(await t.eval('beckyChess.world._checkSq')), 'check resolved');

  t.log('# promotion');
  await t.eval(`beckyChess.loadFEN('8/P7/8/8/8/8/8/k6K w - - 0 1', { mode: '2p' })`);
  await idle();
  await fire('a7a8q');
  await t.sleep(900);
  await t.shot('.shots/fxg-promote.png', 1400);
  await idle();

  t.log('# checkmate: the win show');
  await t.eval(`beckyChess.loadFEN('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', { mode: '2p' })`);
  await idle();
  await fire('d1d8');
  await t.sleep(1900);
  s = await st();
  t.assert(s.particles > 100, `win confetti (${s.particles} particles)`);
  await t.eval("beckyChess.controller.ui.closeDialogs()");
  await t.shot('.shots/fxg-win.png', 1400);
  await t.sleep(2600);
  await t.shot('.shots/fxg-win-late.png', 1400);

  t.log('# draw puff (stalemate)');
  await t.eval(`beckyChess.loadFEN('7k/4Q3/6K1/8/8/8/8/8 w - - 0 1', { mode: '2p' })`);
  await idle();
  s = await st();
  t.assert(s.particles === 0, `new position clears FX (${s.particles})`);
  await t.eval(`beckyChess.move('e7f7')`);
  await idle();
  await t.sleep(1000);
  await t.shot('.shots/fxg-draw.png', 1400);

  t.log('# idle doze (?doze=4) and wake');
  await t.eval(`beckyChess.loadFEN('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', { mode: '2p' })`);
  await idle();
  await until(t, `beckyChess.controller.dozers >= 2 && /zzz|snooz/i.test(beckyChess.getState().statusText)`, 9500);
  const dz = await t.eval('beckyChess.controller.dozers');
  t.assert(dz >= 2, `pieces dozed off (${dz})`);
  t.assert(/zzz|snooz/i.test(await t.eval('beckyChess.getState().statusText')), 'status says Zzz');
  await t.shot('.shots/fxg-doze.png', 1400);
  await t.move(700, 300);
  await t.move(760, 340);
  await t.sleep(400);
  t.assert((await t.eval('beckyChess.controller.dozers')) === 0, 'input wakes everyone');
  t.assert(!(await t.eval('beckyChess.world.dozing')), 'nobody still dozing');

  t.log('# BECKY rain');
  await t.type('becky');
  await t.sleep(1700);
  s = await st();
  t.assert(s.raindogs > 10, `typing BECKY rains hot dogs (${s.raindogs})`);
  await t.shot('.shots/fxg-rain.png', 1400);
  await t.sleep(5200);
  await t.shot('.shots/fxg-rain-rest.png', 1400);

  t.log('# bottle squirt (prop click)');
  await t.eval(`beckyChess.controller.propClicked('bottle_ketchup')`);
  await t.sleep(700);
  await t.shot('.shots/fxg-squirt.png', 1400);
  await until(t, `(() => { const s = beckyChess.fx.stats(); return s.particles === 0 && s.raindogs === 0; })()`, 9000);
  const p1 = (await t.eval('beckyChess.renderInfo()')).programs;
  t.assert(p1 === p0, `no new programs across all effects (${p0} -> ${p1})`);
}
