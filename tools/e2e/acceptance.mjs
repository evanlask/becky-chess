// Final acceptance (automatable part): offline load, every AI level plays a whole game to the end against a
// random mover, GPU context loss + restore mid-game. Run against any copy of the file:
//   npm run build:debug && node tools/cdp.mjs run tools/e2e/acceptance.mjs       (dist/ build)
//   ACCEPT_FILE=/path/to/becky-chess.debug.html node tools/cdp.mjs run tools/e2e/acceptance.mjs --tab <part of that path>
// (with a Chrome from `node tools/cdp.mjs launch` showing that page; see the README)
import { pageUrl } from './_env.mjs';
const URL = pageUrl('ACCEPT_FILE');
const MAX_PLIES = 400;

export default async function acceptance(t) {
  t.log('# offline load');
  await t.offline(true);
  await t.reload(`${URL}?debug=1&mode=2p&fast`);
  await t.sleep(2600);
  let s = await t.eval('beckyChess.waitIdle(10000)');
  const st = await t.eval('beckyChess.status()');
  t.assert(st.phase === 'ready' && !st.errors.length, `loads offline (phase ${st.phase}, errors ${st.errors.length})`);
  t.assert(st.worker === 'worker' || st.worker === 'fallback', `engine up offline (${st.worker}/${st.workerKind})`);
  t.assert(/^ok$/.test(st.fonts), `embedded fonts load offline (${st.fonts})`);
  await t.eval(`beckyChess.move('e2e4')`);
  s = await t.eval('beckyChess.waitIdle(8000)');
  t.assert(s.history.length === 1, 'playable offline');
  await t.offline(false);

  for (let level = 1; level <= 5; level++) {
    t.log(`# AI level ${level} vs a random mover`);
    await t.reload(`${URL}?debug=1&level=${level}&side=w&fast`);
    await t.sleep(2400);
    await t.eval('beckyChess.waitIdle(10000)');
    const t0 = Date.now();
    let r = null;
    for (let i = 0; i < MAX_PLIES; i++) {
      r = await t.eval(`(async () => {
        const c = beckyChess.controller, g = c.game;
        await beckyChess.waitIdle(30000);
        const st = g.status();
        if (st.over || c.result) return { over: true, reason: st.reason || c.result?.reason, winner: st.winner ?? c.result?.winner, plies: g.history().length };
        if (g.turn() !== c.human) return { over: false, waiting: true, plies: g.history().length };
        const ms = g.legalMoves(); const m = ms[Math.floor(Math.random() * ms.length)];
        await beckyChess.move(m.uci + (m.promotion && !m.uci[4] ? 'q' : ''));
        return { over: false, plies: g.history().length };
      })()`);
      if (r.over || r.plies >= MAX_PLIES) break;
    }
    const sum = await t.eval('beckyChess.getState()');
    t.log(`   ${JSON.stringify(r)} in ${((Date.now() - t0) / 1000).toFixed(0)} s · aiMoves ${sum.stats.aiMoves} · fallbacks ${sum.stats.aiFallbacks}`);
    t.assert(r.over || r.plies >= MAX_PLIES, `level ${level}: game reached an end (${r.reason || 'ply cap'})`);
    t.assert(sum.stats.aiFallbacks === 0, `level ${level}: every AI move came from the engine`);
    if (r.over) {
      await t.sleep(600);
      t.assert(!!(await t.eval('beckyChess.dialog()')), `level ${level}: game-over dialog shown`);
    }
    if (level >= 4) t.assert(!r.over || r.winner === 'b' || r.reason !== 'checkmate', `level ${level} never gets mated by a random mover (${r.reason}, winner ${r.winner})`);
  }

  t.log('# GPU context loss mid-game');
  await t.reload(`${URL}?debug=1&mode=2p&fast`);
  await t.sleep(2400);
  await t.eval('beckyChess.waitIdle(8000)');
  await t.eval(`beckyChess.move('e2e4')`);
  await t.eval('beckyChess.waitIdle(8000)');
  await t.eval(`(() => { const x = beckyChess.world.renderer.getContext().getExtension('WEBGL_lose_context'); window.__lc = x; x.loseContext(); return true; })()`);
  await t.sleep(800);
  t.assert(!!(await t.eval(`!!document.querySelector('.fatal.soft')`)), 'shows "Relighting the grill…" while the context is lost');
  await t.eval('window.__lc.restoreContext(), true');
  await t.sleep(2500);
  t.assert(!(await t.eval(`!!document.querySelector('.fatal.soft')`)), 'overlay gone after restore');
  await t.eval(`beckyChess.move('e7e5')`);
  s = await t.eval('beckyChess.waitIdle(8000)');
  t.assert(s.history.length === 2, 'game continues after restore');
  await t.shot('.shots/accept-ctx-restored.png', 1200);
}
