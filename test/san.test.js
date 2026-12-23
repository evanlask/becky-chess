import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/engine/index.js';

const sans = (fen) => new Game(fen).legalMoves().map((m) => m.san);
const sanOf = (fen, uci) => new Game(fen).legalMoves().find((m) => m.uci === uci)?.san;

test('file disambiguation', () => {
  const fen = '4k3/8/8/8/8/8/8/1N3N1K w - - 0 1';
  assert.equal(sanOf(fen, 'b1d2'), 'Nbd2');
  assert.equal(sanOf(fen, 'f1d2'), 'Nfd2');
  assert.equal(sanOf(fen, 'b1c3'), 'Nc3');
});

test('rank disambiguation', () => {
  const fen = '4k3/8/8/R7/8/8/8/R6K w - - 0 1';
  assert.equal(sanOf(fen, 'a1a3'), 'R1a3');
  assert.equal(sanOf(fen, 'a5a3'), 'R5a3');
  assert.equal(sanOf(fen, 'a1b1'), 'Rb1');
});

test('file and rank disambiguation', () => {
  const fen = '4k3/8/8/8/8/Q7/8/Q1Q4K w - - 0 1';
  assert.equal(sanOf(fen, 'a1b2'), 'Qa1b2');
  assert.equal(sanOf(fen, 'c1b2'), 'Qcb2');
  assert.equal(sanOf(fen, 'a3b2'), 'Q3b2');
});

test('a pinned twin does not cause disambiguation', () => {
  // Nc3 is pinned by Ba5 against Ke1, so only Ng3 can reach e2.
  const fen = '4k3/8/8/b7/8/2N3N1/8/4K3 w - - 0 1';
  assert.equal(sanOf(fen, 'g3e2'), 'Ne2');
  assert.equal(sanOf(fen, 'c3e2'), undefined);
  // Unpinned, the same move needs the file.
  assert.equal(sanOf('4k3/8/8/8/8/2N3N1/8/4K3 w - - 0 1', 'g3e2'), 'Nge2');
});

test('pawn moves and captures', () => {
  const fen = 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2';
  assert.equal(sanOf(fen, 'e4d5'), 'exd5');
  assert.equal(sanOf(fen, 'e4e5'), 'e5');
  assert.equal(sanOf(fen, 'f1b5'), 'Bb5+');
});

test('promotions with check', () => {
  const fen = '8/P7/8/8/8/8/8/k6K w - - 0 1';
  assert.deepEqual(sans(fen).filter((s) => s.startsWith('a8')).sort(), ['a8=B', 'a8=N', 'a8=Q+', 'a8=R+']);
});

test('capture-promotions, including exd8=N+', () => {
  const fen = '3r4/4Pk2/8/8/8/8/8/K7 w - - 0 1';
  const all = sans(fen);
  for (const s of ['exd8=N+', 'exd8=Q', 'exd8=R', 'exd8=B', 'e8=Q+', 'e8=R', 'e8=B+', 'e8=N']) {
    assert.ok(all.includes(s), `${s} in ${all}`);
  }
  assert.equal(all.filter((s) => s.startsWith('exd8')).length, 4);
  assert.equal(all.filter((s) => /^e8=/.test(s)).length, 4);
});

test('castling both ways, with check suffix', () => {
  const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  assert.equal(sanOf(fen, 'e1g1'), 'O-O');
  assert.equal(sanOf(fen, 'e1c1'), 'O-O-O');
  assert.equal(sanOf('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1', 'e8c8'), 'O-O-O');
  // O-O with the f1 rook giving check to a king on f8
  assert.equal(sanOf('5k2/8/8/8/8/8/8/4K2R w K - 0 1', 'e1g1'), 'O-O+');
  // king captures: no piece-letter disambiguation, x included
  assert.equal(sanOf('4k3/8/8/8/8/8/3r4/4K3 w - - 0 1', 'e1d2'), 'Kxd2');
});

test('check and mate suffixes', () => {
  const g = new Game();
  for (const m of ['f2f3', 'e7e5', 'g2g4']) g.move(m);
  assert.equal(g.legalMoves().find((m) => m.uci === 'd8h4').san, 'Qh4#');
  assert.equal(sanOf('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'd1d8'), 'Rd8#');
  const info = new Game('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1').legalMoves().find((m) => m.uci === 'd1d8');
  assert.equal(info.check, true);
  assert.equal(info.mate, true);
  const chk = new Game('6k1/8/8/8/8/8/5PPP/3R2K1 w - - 0 1').legalMoves().find((m) => m.uci === 'd1d8');
  assert.deepEqual([chk.san, chk.check, chk.mate], ['Rd8+', true, false]);
});

test('en passant capture that gives discovered check gets +', () => {
  // exd6 e.p. clears the 5th rank between Ra5 and Kh5.
  const fen = '8/8/8/R2pP2k/8/8/8/4K3 w - d6 0 1';
  const m = new Game(fen).legalMoves().find((x) => x.uci === 'e5d6');
  assert.ok(m.enPassant);
  assert.equal(m.san, 'exd6+');
  assert.equal(m.check, true);
});
