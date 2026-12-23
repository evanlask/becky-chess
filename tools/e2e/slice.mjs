// E2E: playable slice. Run: node tools/build first, then node tools/cdp.mjs run tools/e2e/slice.mjs
import { pageUrl, quiet, until, loaded } from './_env.mjs';
const BASE = pageUrl();

export default async function slice(t) {
  const st = () => t.eval('beckyChess.getState()');
  const idle = () => t.eval('beckyChess.waitIdle(15000)');
  const clickPiece = async (sq) => { const p = await t.eval(`beckyChess.pieceToClient('${sq}')`); await t.click(p.x, p.y); };
  const clickSquare = async (sq) => { const p = await t.eval(`beckyChess.squareToClient('${sq}')`); await t.click(p.x, p.y); };
  const clickMove = async (uci, capture = false) => {
    await clickPiece(uci.slice(0, 2));
    await t.sleep(60);
    const s = await st();
    if (s.selected !== uci.slice(0, 2)) t.log('    (selected', s.selected, 'expected', uci.slice(0, 2), ')');
    if (capture) await clickPiece(uci.slice(2, 4)); else await clickSquare(uci.slice(2, 4));
    await t.sleep(60);
    return idle();
  };

  // ---------------------------------------------------------------- 1. Fool's mate by clicks (2P, camera swings)
  t.log('# Fool\'s mate by clicks (2-player)');
  await t.reload(`${BASE}?debug=1&mode=2p&fast`);
  await loaded(t, 1500);
  let s = await idle();
  t.assert(s.state === 'IDLE' && s.turn === 'w', 'starts idle, Mustard to move');
  for (const mv of ['f2f3', 'e7e5', 'g2g4']) {
    s = await clickMove(mv);
    t.assert(s.history[s.history.length - 1] === mv, `played ${mv}`);
  }
  s = await clickMove('d8h4');
  t.assert(s.status.over && s.status.reason === 'checkmate' && s.status.winner === 'b', 'Qh4# is checkmate for Ketchup');
  await until(t, `/gameover/.test(beckyChess.dialog() || "")`, 400);
  t.assert(/gameover/.test(await t.eval('beckyChess.dialog() || ""')), 'game-over dialog shown');
  await t.shot('.shots/e2e-foolsmate.png', 1400);

  // ---------------------------------------------------------------- 2. Undo while the AI is thinking
  t.log('# Undo during AI thinking (level 5)');
  await t.reload(`${BASE}?debug=1&level=5&fast`);
  await loaded(t, 1500);
  await idle();
  await clickPiece('e2');
  await clickSquare('e4');
  await t.sleep(250);
  s = await st();
  t.assert(s.state === 'AI_THINKING' || s.state === 'ANIMATING', `AI busy after e4 (${s.state})`);
  await t.eval('beckyChess.undo()');
  s = await idle();
  t.assert(s.history.length === 0 && s.turn === 'w', 'undo took back e4 and cancelled the AI');
  await t.sleep(2200);
  s = await st();
  t.assert(s.history.length === 0 && s.state === 'IDLE', 'no stale AI move arrives afterwards');

  // ---------------------------------------------------------------- 3. Normal AI reply + undo 2
  t.log('# AI reply then take-backsies');
  await clickMove('d2d4');
  s = await idle();
  t.assert(s.history.length === 2 && s.turn === 'w', `AI replied (${s.san.join(' ')})`);
  await t.eval('beckyChess.undo()');
  s = await idle();
  t.assert(s.history.length === 0, 'undo removed the AI reply and the human move');

  // ---------------------------------------------------------------- 4. Under-promotion by drag + dialog
  t.log('# Under-promotion (drag a7-a8, pick Knight)');
  await t.eval(`beckyChess.loadFEN('8/P7/8/8/8/8/8/k6K w - - 0 1', {mode: '2p'})`);
  await quiet(t, 300);
  const a = await t.eval(`beckyChess.pieceToClient('a7')`);
  const b = await t.eval(`beckyChess.squareToClient('a8')`);
  await t.drag(a.x, a.y, b.x, b.y, 14, 220);
  await quiet(t, 300);
  s = await st();
  t.assert(s.state === 'PROMOTION_PENDING' || s.state === 'PROMO_PENDING', `promotion pending (${s.state})`);
  t.assert(/promo/.test(await t.eval('beckyChess.dialog() || ""')), 'promotion dialog open');
  await t.eval(`beckyChess.promo('n')`);
  s = await idle();
  t.assert(s.history[0] === 'a7a8n' && /^N/.test(s.fen.split(' ')[0]), `promoted to a knight (${s.san[0]})`);
  t.assert((await t.eval('beckyChess.actors()')).includes('a8:wN'), 'a knight actor stands on a8');

  // ---------------------------------------------------------------- 5. Illegal move feedback
  t.log('# Illegal + pinned-piece feedback');
  await t.eval(`beckyChess.loadFEN('4k3/8/8/8/8/8/4R3/4K3 b - - 0 1', {mode: '2p'})`);
  // black king can't move onto the e-file next to the rook: e8-e7 is illegal (attacked)
  await quiet(t, 300);
  const before = (await st()).stats.illegal;
  await clickPiece('e8');
  await t.sleep(120);
  await clickSquare('e7');
  await t.sleep(250);
  s = await st();
  t.assert(s.stats.illegal === before + 1 && s.history.length === 0 && /King/.test(s.statusText), `illegal king move refused (${s.statusText})`);

  // ---------------------------------------------------------------- 6. Framing: every square inside the board slot
  t.log('# Framing: all 64 squares inside #board-slot');
  await t.eval(`beckyChess.newGame({mode: 'ai', animate: false})`);
  await quiet(t, 500);
  const fr = await t.eval(`(() => { const r = beckyChess.slotRect(); const sq = beckyChess.allSquares(); let bad = [];
    for (const [k, p] of Object.entries(sq)) if (p.x < r.x || p.x > r.x + r.w || p.y < r.y || p.y > r.y + r.h) bad.push(k);
    return { bad, r, w: innerWidth, h: innerHeight }; })()`);
  t.assert(fr.bad.length === 0, `squares in slot at ${fr.w}x${fr.h} (bad: ${fr.bad.join(',') || 'none'})`);
  await t.shot('.shots/e2e-final.png', 1400);
}
