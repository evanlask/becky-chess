import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Game, START_FEN } from '../src/engine/index.js';

function play(g, moves) {
  for (const m of moves) {
    const r = g.move(m);
    assert.ok(r, `move ${m} should be legal in ${g.fen()}`);
  }
  return g;
}
const ucis = (g) => g.legalMoves().map((m) => m.uci).sort();

describe('basic API', () => {
  test('start position', () => {
    const g = new Game();
    assert.equal(g.fen(), START_FEN);
    assert.equal(g.startFen(), START_FEN);
    assert.equal(g.turn(), 'w');
    assert.equal(g.moveNumber(), 1);
    assert.equal(g.legalMoves().length, 20);
    assert.deepEqual(g.get('e1'), { type: 'k', color: 'w' });
    assert.deepEqual(g.get('d8'), { type: 'q', color: 'b' });
    assert.equal(g.get('e4'), null);
    assert.equal(g.pieces().length, 32);
    assert.deepEqual(g.material(), { w: 39, b: 39 });
    assert.equal(g.kingSquare('w'), 'e1');
    assert.equal(g.kingSquare('b'), 'e8');
    assert.equal(g.legalMovesFrom('g1').map((m) => m.san).sort().join(), 'Nf3,Nh3');
    assert.match(g.ascii(), /r {2}n {2}b {2}q {2}k/);
    assert.deepEqual(g.status(), { over: false, result: null, reason: null, winner: null, inCheck: false });
  });

  test('invalid FENs throw', () => {
    for (const bad of [
      '', 'garbage', '8/8/8/8/8/8/8/8 w - - 0 1', // no kings
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1',
      'rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN w KQkq - 0 1',
      'Pnbqkbnr/pppppppp/8/8/8/8/1PPPPPPP/RNBQKBNR w KQkq - 0 1', // pawn on 8th rank
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - x 1',
      '4k3/8/8/8/8/8/4R3/4K3 w - - 0 1', // side not to move in check
      'kk6/8/8/8/8/8/8/4K3 w - - 0 1',
    ]) {
      assert.throws(() => new Game(bad), Error, bad);
    }
  });

  test('FEN sanitizes castling rights and en passant square', () => {
    assert.equal(new Game('r3k3/8/8/8/8/8/8/4K2R w KQkq - 0 1').fen(), 'r3k3/8/8/8/8/8/8/4K2R w Kq - 0 1');
    assert.equal(new Game('r3k2r/8/8/8/8/8/8/R4K1R w KQkq - 0 1').fen(), 'r3k2r/8/8/8/8/8/8/R4K1R w kq - 0 1');
    // e3 with no black pawn able to capture
    assert.equal(
      new Game('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1').fen(),
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    );
    // ep square on the wrong rank for the side to move
    assert.equal(new Game('4k3/8/8/3pP3/8/8/8/4K3 w - d3 0 1').fen(), '4k3/8/8/3pP3/8/8/8/4K3 w - - 0 1');
    // a genuine capturable ep square is kept
    assert.equal(new Game('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1').fen(), '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
    // four-field FEN accepted
    assert.equal(new Game('4k3/8/8/8/8/8/8/4K3 w - -').fen(), '4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  });

  test('move() accepts UCI strings and objects; illegal input returns null and leaves state untouched', () => {
    const g = new Game();
    assert.equal(g.move('e2e5'), null);
    assert.equal(g.move({ from: 'e7', to: 'e5' }), null);
    assert.equal(g.move('zzz'), null);
    assert.equal(g.move(null), null);
    assert.equal(g.fen(), START_FEN);
    const m = g.move({ from: 'e2', to: 'e4' });
    assert.equal(m.san, 'e4');
    assert.equal(m.doublePush, true);
    assert.equal(g.move('e7e5').uci, 'e7e5');
    assert.equal(g.move('Nf3').uci, 'g1f3'); // SAN accepted as a convenience
    assert.deepEqual(g.uciHistory(), ['e2e4', 'e7e5', 'g1f3']);
    assert.equal(g.history().length, 3);
  });

  test('promotion requires a piece; MoveInfo fields for castling / en passant / promotion', () => {
    const g = new Game('r3k2r/1P6/8/3pP3/8/8/8/R3K2R w KQkq d6 0 1');
    assert.equal(g.move('b7b8'), null);
    const ep = g.legalMoves().find((m) => m.uci === 'e5d6');
    assert.equal(ep.enPassant, true);
    assert.equal(ep.captured, 'p');
    assert.equal(ep.captureSquare, 'd5');
    const oo = g.legalMoves().find((m) => m.uci === 'e1g1');
    assert.deepEqual([oo.castle, oo.rookFrom, oo.rookTo, oo.san], ['K', 'h1', 'f1', 'O-O']);
    const ooo = g.legalMoves().find((m) => m.uci === 'e1c1');
    assert.deepEqual([ooo.castle, ooo.rookFrom, ooo.rookTo, ooo.san], ['Q', 'a1', 'd1', 'O-O-O']);
    const promo = g.move({ from: 'b7', to: 'a8', promotion: 'N' });
    assert.deepEqual([promo.piece, promo.promotion, promo.captured, promo.captureSquare], ['p', 'n', 'r', 'a8']);
    assert.deepEqual(g.get('a8'), { type: 'n', color: 'w' });
  });
});

describe('game end', () => {
  test("fool's mate is checkmate for black", () => {
    const g = play(new Game(), ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    assert.equal(g.history()[3].san, 'Qh4#');
    assert.deepEqual(g.status(), { over: true, result: '0-1', reason: 'checkmate', winner: 'b', inCheck: true });
    assert.equal(g.legalMoves().length, 0);
  });

  test('stalemate', () => {
    const g = new Game('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    assert.deepEqual(g.status(), { over: true, result: '1/2-1/2', reason: 'stalemate', winner: null, inCheck: false });
  });

  test('threefold via knight shuffles counts the start position', () => {
    const g = new Game();
    const cycle = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
    play(g, cycle);
    assert.equal(g.status().over, false); // start position seen twice
    play(g, cycle.slice(0, 3));
    assert.equal(g.status().over, false);
    play(g, ['f6g8']);
    assert.deepEqual(g.status(), { over: true, result: '1/2-1/2', reason: 'threefold', winner: null, inCheck: false });
    g.undo();
    assert.equal(g.status().over, false);
  });

  test('rook out and back after losing a castling right is not a repetition', () => {
    const g = new Game();
    play(g, ['g1f3', 'g8f6', 'f3g1', 'f6g8']); // start position x2
    play(g, ['g1f3', 'g8f6', 'h1g1', 'f6g8', 'g1h1', 'g8f6', 'f3g1', 'f6g8']);
    // Same placement as the start a third time, but white lost the K right.
    assert.equal(g.fen().split(' ')[2], 'Qkq');
    assert.equal(g.status().over, false);
  });

  test('after 1.e4 the key ignores en passant when no pawn can capture', () => {
    const g = play(new Game(), ['e2e4']);
    assert.equal(g.fen().split(' ')[3], '-');
    // Return to the post-1.e4 position twice more by shuffling knights.
    const cycle = ['g8f6', 'g1f3', 'f6g8', 'f3g1'];
    play(g, cycle);
    assert.equal(g.status().over, false);
    play(g, cycle);
    assert.equal(g.status().reason, 'threefold');
  });

  test('the key includes the en passant file when an en passant capture is legal', () => {
    const g = new Game('4k3/8/8/8/3p4/8/4P3/4K3 w - - 0 1');
    play(g, ['e2e4']); // dxe3 is legal now
    assert.equal(g.fen().split(' ')[3], 'e3');
    const cycle = ['e8d8', 'e1d1', 'd8e8', 'd1e1'];
    play(g, cycle);
    play(g, cycle);
    // post-e4 placement seen 3 times, but the first had a legal ep capture
    assert.equal(g.status().over, false);
    play(g, cycle);
    assert.equal(g.status().reason, 'threefold');
  });

  test('a pinned en passant capture does not count in the key', () => {
    // After ...d7d5 the e5 pawn could capture d6 only if the king weren't pinned on the 5th rank.
    const g = new Game('3k4/3p4/8/K3P2q/8/8/8/8 b - - 0 1');
    play(g, ['d7d5']);
    assert.equal(g.fen().split(' ')[3], 'd6'); // pseudo-legal ep square stays in the FEN
    assert.ok(!g.legalMoves().some((m) => m.enPassant));
    const cycle = ['a5a4', 'h5h6', 'a4a5', 'h6h5'];
    play(g, cycle);
    play(g, cycle);
    assert.equal(g.status().reason, 'threefold');
  });

  test('mate on the 100th half-move wins rather than drawing', () => {
    const g = new Game('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 99 60');
    assert.equal(g.status().over, false);
    const m = g.move('d1d8');
    assert.equal(m.san, 'Rd8#');
    assert.equal(g.fen().split(' ')[4], '100');
    assert.deepEqual(g.status(), { over: true, result: '1-0', reason: 'checkmate', winner: 'w', inCheck: true });
  });

  test('fifty-move draw', () => {
    const g = new Game('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 99 60');
    play(g, ['g1f1']);
    assert.deepEqual(g.status(), { over: true, result: '1/2-1/2', reason: 'fifty-move', winner: null, inCheck: false });
    const g2 = new Game('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 99 60');
    play(g2, ['h2h3']); // a pawn move resets the clock
    assert.equal(g2.status().over, false);
  });

  test('insufficient material', () => {
    const yes = [
      '8/8/8/4k3/8/8/8/4K3 w - - 0 1', // K v K
      '8/8/8/4k3/8/8/8/2B1K3 w - - 0 1', // K+B v K
      '8/8/8/4k3/8/8/8/1N2K3 w - - 0 1', // K+N v K
      '8/8/8/4k3/8/8/8/1n2K3 w - - 0 1', // K v K+N
      '8/8/8/4k3/8/4B3/8/2B1K3 w - - 0 1', // two same-colour bishops
      '8/8/8/4k3/1b6/8/8/2B1K3 w - - 0 1', // K+B v K+B, same colour (c1, b4 both dark)
      '5b2/8/8/4k3/8/8/8/2B1K3 w - - 0 1', // f8 is dark too
    ];
    const no = [
      '8/8/8/4k3/8/8/8/1N1nK3 w - - 0 1', // K+N v K+N
      '8/8/8/4k3/8/8/8/1N2K1N1 w - - 0 1', // K+2N v K
      '8/8/8/4k3/8/8/8/2BBK3 w - - 0 1', // opposite-colour bishops
      '8/8/8/4k3/2b5/8/8/2B1K3 w - - 0 1', // K+B v K+B, opposite colours (c1 dark, c4 light)
      '8/8/8/4k3/8/8/8/1NB1K3 w - - 0 1', // K+B+N v K
      '8/8/8/4k3/8/8/4P3/4K3 w - - 0 1', // pawn
      '8/8/8/4k3/8/8/8/R3K3 w - - 0 1', // rook
      '8/8/8/4k3/8/8/8/3QK3 w - - 0 1', // queen
    ];
    for (const fen of yes) assert.equal(new Game(fen).status().reason, 'insufficient-material', fen);
    for (const fen of no) assert.equal(new Game(fen).status().over, false, fen);
  });
});

describe('castling', () => {
  test('both castles available', () => {
    const g = new Game('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    assert.ok(ucis(g).includes('e1g1') && ucis(g).includes('e1c1'));
  });
  test('not out of check', () => {
    const g = new Game('4k3/8/8/8/4r3/8/8/R3K2R w KQ - 0 1');
    assert.ok(!ucis(g).includes('e1g1') && !ucis(g).includes('e1c1'));
    assert.equal(g.leavesKingInCheck('e1', 'g1'), true);
    assert.equal(g.leavesKingInCheck('e1', 'c1'), true);
  });
  test('not through an attacked square', () => {
    const g = new Game('4k3/8/8/8/5r2/8/8/R3K2R w KQ - 0 1');
    assert.ok(!ucis(g).includes('e1g1'));
    assert.ok(ucis(g).includes('e1c1'));
    assert.equal(g.leavesKingInCheck('e1', 'g1'), true);
    const g2 = new Game('4k3/8/8/8/3r4/8/8/R3K2R w KQ - 0 1');
    assert.ok(!ucis(g2).includes('e1c1'));
    assert.ok(ucis(g2).includes('e1g1'));
  });
  test('not into check', () => {
    const g = new Game('4k3/8/8/8/6r1/8/8/R3K2R w KQ - 0 1');
    assert.ok(!ucis(g).includes('e1g1'));
    assert.equal(g.leavesKingInCheck('e1', 'g1'), true);
    const g2 = new Game('4k3/8/8/8/2r5/8/8/R3K2R w KQ - 0 1');
    assert.ok(!ucis(g2).includes('e1c1'));
  });
  test('b1/b8 may be attacked but must be empty', () => {
    assert.ok(ucis(new Game('4k3/8/8/8/1r6/8/8/R3K2R w KQ - 0 1')).includes('e1c1'));
    assert.ok(!ucis(new Game('4k3/8/8/8/8/8/8/RN2K2R w KQ - 0 1')).includes('e1c1'));
    assert.ok(ucis(new Game('r3k3/8/8/8/1R6/8/8/4K3 b q - 0 1')).includes('e8c8'));
    assert.ok(!ucis(new Game('rn2k3/8/8/8/8/8/8/4K3 b q - 0 1')).includes('e8c8'));
  });
  test('castling moves the rook; undo puts it back', () => {
    const g = new Game('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    play(g, ['e1g1']);
    assert.deepEqual(g.get('f1'), { type: 'r', color: 'w' });
    assert.equal(g.get('h1'), null);
    assert.equal(g.fen().split(' ')[2], 'kq');
    play(g, ['e8c8']);
    assert.deepEqual(g.get('d8'), { type: 'r', color: 'b' });
    assert.equal(g.fen(), '2kr3r/8/8/8/8/8/8/R4RK1 w - - 2 2');
    g.undo();
    g.undo();
    assert.equal(g.fen(), 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  });
  test('capturing a rook on its home square removes that right', () => {
    const g = new Game('r3k2r/8/8/8/8/8/1B6/R3K2R w KQkq - 0 1');
    play(g, ['b2h8']);
    assert.equal(g.fen().split(' ')[2], 'KQq');
    assert.ok(!ucis(g).includes('e8g8'));
  });
  test('capture-promotion onto a8 removes black queenside right', () => {
    const g = new Game('r3k2r/1P6/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const m = g.move('b7a8q');
    assert.equal(m.san, 'bxa8=Q+');
    assert.equal(g.fen().split(' ')[2], 'KQk');
  });
  test('rook or king moves remove rights permanently', () => {
    const g = new Game('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    play(g, ['h1h2', 'a8a7', 'h2h1', 'a7a8']);
    assert.equal(g.fen().split(' ')[2], 'Qk');
    assert.ok(!ucis(g).includes('e1g1'));
    play(g, ['e1d1', 'e8d8', 'd1e1', 'd8e8']);
    assert.equal(g.fen().split(' ')[2], '-');
  });
});

describe('en passant', () => {
  test('captured pawn is removed from to-16 / to+16', () => {
    const g = new Game('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
    play(g, ['e5d6']);
    assert.equal(g.get('d5'), null);
    assert.deepEqual(g.get('d6'), { type: 'p', color: 'w' });
    const b = new Game('4k3/8/8/8/3Pp3/8/8/4K3 b - d3 0 1');
    play(b, ['e4d3']);
    assert.equal(b.get('d4'), null);
    assert.deepEqual(b.get('d3'), { type: 'p', color: 'b' });
  });
  test('horizontal pin: exd6 is illegal', () => {
    const g = new Game('8/8/8/K2pP2q/8/8/8/7k w - d6 0 1');
    assert.ok(!ucis(g).includes('e5d6'));
    assert.equal(g.leavesKingInCheck('e5', 'd6'), true);
    assert.equal(g.move('e5d6'), null);
  });
  test('ep only on the very next move', () => {
    const g2 = new Game('4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1');
    play(g2, ['d7d5']);
    assert.ok(ucis(g2).includes('e5d6'));
    play(g2, ['e1e2', 'e8e7']);
    assert.ok(!ucis(g2).includes('e5d6'));
  });
});

describe('leavesKingInCheck', () => {
  test('pinned piece and king moves', () => {
    const g = new Game('4k3/4r3/8/8/8/8/4N3/4K3 w - - 0 1');
    assert.equal(g.leavesKingInCheck('e2', 'c3'), true);
    assert.equal(g.leavesKingInCheck('e1', 'd1'), false);
    const g2 = new Game('4k3/8/8/8/8/8/3r4/4K3 w - - 0 1');
    assert.equal(g2.leavesKingInCheck('e1', 'd1'), true);
    assert.equal(g2.leavesKingInCheck('e1', 'f2'), true);
    assert.equal(g2.leavesKingInCheck('e1', 'd2'), false); // Kxd2 is legal
    assert.equal(g2.leavesKingInCheck('e1', 'f1'), false);
  });
  test('false for moves that are not pseudo-legal at all', () => {
    const g = new Game();
    assert.equal(g.leavesKingInCheck('e2', 'e5'), false);
    assert.equal(g.leavesKingInCheck('e4', 'e5'), false);
    assert.equal(g.leavesKingInCheck('e7', 'e5'), false); // opponent's piece
    assert.equal(g.leavesKingInCheck('e1', 'g1'), false); // blocked castle
    assert.equal(g.leavesKingInCheck('zz', 'e5'), false);
  });
  test('failing to answer a check', () => {
    const g = play(new Game(), ['e2e4', 'f7f6', 'd2d4', 'g7g5', 'd1h5']);
    assert.equal(g.inCheck(), true);
    assert.equal(g.leavesKingInCheck('a7', 'a6'), true);
    assert.equal(g.leavesKingInCheck('g5', 'g4'), true);
    assert.equal(g.status().reason, 'checkmate');
  });
});

describe('undo and history', () => {
  test('undo restores every intermediate position', () => {
    const g = new Game('r3k2r/1P1p4/8/4P3/8/8/6p1/R3KB1R b KQkq - 0 1');
    const seq = ['d7d5', 'e5d6', 'g2h1q', 'b7a8n', 'e8g8', 'e1c1'];
    const fens = [g.fen()];
    for (const m of seq) {
      play(g, [m]);
      fens.push(g.fen());
    }
    assert.equal(g.history().length, seq.length);
    for (let i = seq.length - 1; i >= 0; i--) {
      const u = g.undo();
      assert.equal(u.uci, seq[i]);
      assert.equal(g.fen(), fens[i]);
    }
    assert.equal(g.undo(), null);
    assert.equal(g.legalMoves().length, new Game(fens[0]).legalMoves().length);
  });

  test('reset', () => {
    const g = play(new Game(), ['e2e4']);
    g.reset();
    assert.equal(g.fen(), START_FEN);
    assert.equal(g.history().length, 0);
    g.reset('4k3/8/8/8/8/8/8/4K3 b - - 3 40');
    assert.equal(g.turn(), 'b');
    assert.equal(g.moveNumber(), 40);
    assert.equal(g.startFen(), '4k3/8/8/8/8/8/8/4K3 b - - 3 40');
  });

  test('returned MoveInfo objects are copies', () => {
    const g = new Game();
    g.legalMoves()[0].san = 'XXX';
    assert.ok(!g.legalMoves().some((m) => m.san === 'XXX'));
  });
});

describe('pgn', () => {
  test("fool's mate", () => {
    const g = play(new Game(), ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
    const pgn = g.pgn({ White: 'Becky', Date: '2026.12.18' });
    assert.match(pgn, /^\[Event "Becky Chess"\]$/m);
    assert.match(pgn, /^\[White "Becky"\]$/m);
    assert.match(pgn, /^\[Date "2026\.12\.18"\]$/m);
    assert.match(pgn, /^\[Result "0-1"\]$/m);
    assert.ok(!/SetUp/.test(pgn));
    assert.match(pgn, /\n\n1\. f3 e5 2\. g4 Qh4# 0-1\n$/);
  });
  test('custom start with black to move, unfinished game', () => {
    const fen = '4k3/8/8/8/8/8/4P3/4K3 b - - 0 12';
    const g = play(new Game(fen), ['e8d7', 'e2e4', 'd7c6']);
    const pgn = g.pgn();
    assert.match(pgn, /^\[SetUp "1"\]$/m);
    assert.match(pgn, new RegExp(`^\\[FEN "${fen}"\\]$`, 'm'));
    assert.match(pgn, /^\[Result "\*"\]$/m);
    assert.match(pgn, /\n\n12\.\.\. Kd7 13\. e4 Kc6 \*\n$/);
  });
  test('long games wrap below 80 columns', () => {
    const g = new Game();
    play(g, ['e2e4', 'e7e5', 'd2d4', 'd7d5', 'c2c4', 'c7c5', 'b2b4', 'b7b5', 'a2a4', 'a7a5']);
    for (let i = 0; i < 2; i++) play(g, i % 2 ? ['c3b1', 'c6b8'] : ['b1c3', 'b8c6']);
    play(g, ['g1f3', 'g8f6', 'f1d3', 'f8d6', 'e1g1', 'e8g8', 'h2h3', 'h7h6']);
    const body = g.pgn().split('\n\n')[1];
    for (const line of body.trim().split('\n')) assert.ok(line.length < 80, line);
  });
});
