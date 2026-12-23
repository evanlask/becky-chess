// E2E: interrupting animations (undo / new game / rematch / resign / Esc / Konami at the wrong moment)
// must leave the 3D board exactly matching the game.
// Run: npm run e2e -- --only races
import { pageUrl, loaded } from './_env.mjs';
const BASE = pageUrl() + '?debug=1&mode=2p';

const CHECK = `(() => {
  const w = beckyChess.world, c = beckyChess.controller, g = c.game;
  const want = new Map(g.pieces().map((p) => [p.square, p.type.toUpperCase() + p.color]));
  const have = new Map([...w.actors].map(([sq, a]) => [sq, a.type + a.color]));
  const diff = [];
  for (const [sq, v] of want) if (have.get(sq) !== v) diff.push(sq + ' wants ' + v + ' has ' + have.get(sq));
  for (const [sq, v] of have) if (!want.has(sq)) diff.push(sq + ' extra ' + v);
  for (const [sq, a] of w.actors) {
    if (a.busy) continue;
    if (a.object.position.distanceTo(w.squarePos(sq)) > 0.05) diff.push(sq + ' drawn off its square');
    if (!a.object.parent || !a.object.visible || a._scale < 0.5) diff.push(sq + ' invisible');
    if (a.dragging) diff.push(sq + ' still dragging');
  }
  const tracked = new Set([...w.allActors()].map((a) => a.object));
  const ghosts = w.scene.children.filter((o) => /^[KQRBNPC]_(mustard|ketchup)/.test(o.name) && !tracked.has(o));
  if (ghosts.length) diff.push(ghosts.length + ' untracked piece(s) in the scene: ' + ghosts.map((o) => o.name).join(','));
  const cap = c.captured();
  for (const col of ['w', 'b']) {
    const bag = w.bagged[col].map((a) => a.type).join('');
    const exp = cap[col].map((x) => x.toUpperCase()).join('');
    if (bag !== exp) diff.push('bag ' + col + ' has "' + bag + '" wants "' + exp + '"');
  }
  return diff;
})()`;

export default async function races(t) {
  const idle = (ms = 10000) => t.eval(`beckyChess.waitIdle(${ms})`);
  const fire = (js) => t.eval(`(${js}, true)`);
  const settle = async (ms = 1800) => { await idle(); await t.sleep(ms); await idle(); };
  const consistent = async (label) => {
    const d = await t.eval(CHECK);
    t.assert(d.length === 0, `${label}${d.length ? ': ' + d.join('; ') : ''}`);
  };
  // never hang the suite: a step that doesn't finish in 15 s is a failure in itself
  const timed = (js) => t.eval(`Promise.race([Promise.resolve(${js}).then(() => 'ok'), new Promise((r) => setTimeout(() => r('TIMEOUT'), 15000))])`);
  const load = async (fen, opts = "{ mode: '2p' }") => {
    const r = await timed(`beckyChess.loadFEN('${fen}', ${opts})`);
    t.assert(r === 'ok', `loadFEN ${fen.split(' ')[0]} finished (${r})`);
    await idle();
  };

  await t.reload(BASE);
  await loaded(t, 2600);
  await idle();
  await t.eval(`beckyChess.controller.settings.set('autoQueen', false)`);

  t.log('# 1. undo during the promotion animation');
  for (const delay of [350, 600, 900]) {
    await load('k7/4P3/8/8/8/8/8/4K3 w - - 0 1');
    await fire(`beckyChess.move('e7e8q')`);
    await t.sleep(delay);
    await fire('beckyChess.undo()');
    await settle();
    await consistent(`undo ${delay} ms into a promotion`);
  }
  t.log('# 1b. new game during the promotion animation');
  await load('3k4/P7/8/8/8/8/8/4K3 w - - 0 1');
  await fire(`beckyChess.move('a7a8q')`);
  await t.sleep(600);
  await fire(`beckyChess.controller.newGame({ mode: '2p' })`);
  await settle(2500);
  await consistent('new game during a promotion');

  t.log('# 2. undo during a capture, before the attacker lands');
  for (const delay of [60, 150, 260]) {
    await load('k7/p7/8/8/8/8/8/R3K3 w - - 0 1');
    await fire(`beckyChess.move('a1a7')`);
    await t.sleep(delay);
    await fire('beckyChess.undo()');
    await settle();
    await consistent(`undo ${delay} ms into a capture`);
  }

  t.log('# 3. undo right after checkmate (victory hops in flight)');
  await load('k7/8/1K6/8/8/8/P7/7R w - - 0 1');
  await timed(`beckyChess.move('h1h8')`);
  await t.sleep(250);
  await fire('beckyChess.undo()');
  await settle(2200);
  await consistent('undo 250 ms after mate');

  t.log('# 4. rematch vs the AI keeps the player name');
  await t.eval(`beckyChess.controller.newGame({ mode: 'ai', level: 1, human: 'w', names: { w: 'Becky' }, animate: false })`);
  await idle();
  await t.eval('beckyChess.controller.rematch()');
  await idle();
  const nm = await t.eval('beckyChess.controller.names[beckyChess.controller.human]');
  t.assert(nm === 'Becky', `rematch keeps the name (got "${nm}")`);

  t.log('# 5. resigning after delivering mate cannot flip the result');
  await load('k7/8/1K6/8/8/8/8/7R w - - 0 1', "{ mode: 'ai', level: 1, human: 'w' }");
  await fire(`beckyChess.move('h1h8')`);
  await t.sleep(80);
  await fire('beckyChess.controller.resign()');
  await t.sleep(900);
  await t.eval(`beckyChess.clickDialog('I’m stuffed')`);
  await settle(800);
  const res = await t.eval('beckyChess.getState().result');
  t.assert(res?.reason === 'checkmate' && res?.winner === 'w', `still a checkmate win (${JSON.stringify(res)})`);

  t.log('# 6. Escape mid-drag');
  await load('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  await t.eval(`(() => { const c = beckyChess.controller; c.dragStart('e2'); const p = beckyChess.squareToClient('e5'); c.dragMove(p.x, p.y); return true; })()`);
  await t.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })), true`);
  await t.eval('beckyChess.controller.dragEnd(), true');
  await settle(600);
  await consistent('Esc mid-drag');

  t.log('# 7. Konami while the promotion dialog is open');
  await load('k7/4P3/8/8/8/8/8/4K3 w - - 0 1');
  await t.eval(`beckyChess.tap('e7'), true`);
  await fire(`beckyChess.tap('e8')`); // resolves only once a piece is picked, so don't wait on it
  await t.sleep(900);
  t.assert((await t.eval('beckyChess.controller.state')) === 'PROMO_PENDING', 'promotion dialog open');
  await t.eval(`(() => { for (const k of ['ArrowUp','ArrowUp','ArrowDown','ArrowDown','ArrowLeft','ArrowRight','ArrowLeft','ArrowRight','b','a']) window.dispatchEvent(new KeyboardEvent('keydown', { key: k })); return true; })()`);
  await t.sleep(600);
  await t.eval('beckyChess.promo()');
  await settle(1200);
  await consistent('Konami during promotion, then cancel');
  await t.eval('beckyChess.world.cornDog && beckyChess.eggs.cornDog(false)');
  await settle(600);

  t.log('# 8. Corn Dog Mode click areas match the models');
  await load('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  await t.eval('beckyChess.eggs.cornDog(true)');
  await settle(900);
  for (const sq of ['e1', 'e2', 'd8']) {
    const pt = await t.eval(`beckyChess.world.pieceToClient('${sq}')`);
    const hit = await t.eval(`beckyChess.world.pick(${pt.x}, ${pt.y}).pieceSq`);
    t.assert(hit === sq, `corn dog on ${sq} is clickable (${hit})`);
  }
  const nb = await t.eval(`(() => { const w = beckyChess.world; const a = w.actors.get('e1'); const p = w.squareToClient('d1'); return w.pick(p.x, p.y).pieceSq; })()`);
  t.assert(nb !== 'e1', `the corn dog king doesn't steal clicks meant for d1 (${nb})`);
  await t.eval('beckyChess.eggs.cornDog(false)');
  await settle(900);

  t.log('# 9. 2-player undo swings the camera back to the side to move');
  await t.eval(`beckyChess.controller.settings.set('cameraSwing', true)`);
  await load('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  await timed(`beckyChess.move('e2e4')`);
  await idle();
  await timed('beckyChess.undo()');
  await settle(1200);
  const cam = await t.eval(`(() => { const r = beckyChess.world.rig; const d = Math.atan2(Math.sin(r.az - r.seatAz('w')), Math.cos(r.az - r.seatAz('w'))); return Math.abs(d); })()`);
  t.assert(cam < 0.05, `camera back at Mustard's seat after undo (off by ${cam.toFixed(2)} rad)`);
}
