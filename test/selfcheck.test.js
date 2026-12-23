// Self-check perft: at every node the incremental Zobrist hash and PeSTO sums
// must equal a from-scratch recomputation, and make/unmake must restore the
// position exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFen } from '../src/engine/fen.js';
import { generateMoves } from '../src/engine/movegen.js';
import { computeEvalTerms, evaluate } from '../src/engine/eval.js';
import { moveToUci } from '../src/engine/constants.js';

function sameState(a, b) {
  // sp-independent comparison of everything make/unmake touches
  return JSON.stringify(a) === JSON.stringify(b);
}

function verifyNode(pos, path) {
  const h = pos.computeHash();
  if (h.lo !== pos.hlo || h.hi !== pos.hhi) assert.fail(`hash mismatch after ${path.join(' ')}`);
  const e = computeEvalTerms(pos.board);
  if (e.mg !== pos.mg || e.eg !== pos.eg || e.phase !== pos.phase) {
    assert.fail(`eval mismatch after ${path.join(' ')}: ${JSON.stringify(e)} vs ${pos.mg},${pos.eg},${pos.phase}`);
  }
  // counts and king squares
  const counts = new Array(16).fill(0);
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88 || !pos.board[sq]) continue;
    counts[pos.board[sq]]++;
    if ((pos.board[sq] & 7) === 6) assert.equal(pos.kings[pos.board[sq] >> 3], sq, 'king square');
  }
  assert.deepEqual(Array.from(pos.counts), counts, `counts after ${path.join(' ')}`);
}

function selfCheck(pos, depth, path = []) {
  verifyNode(pos, path);
  if (depth === 0) return 1;
  const buf = new Int32Array(320);
  const n = generateMoves(pos, buf, 0, false);
  const before = pos.snapshot();
  const evalBefore = evaluate(pos);
  let nodes = 0;
  for (let i = 0; i < n; i++) {
    const m = buf[i];
    pos.make(m);
    if (!pos.leftInCheck()) {
      path.push(moveToUci(m));
      nodes += selfCheck(pos, depth - 1, path);
      path.pop();
    }
    pos.unmake();
    const after = pos.snapshot();
    if (!sameState(before, after)) assert.fail(`make/unmake of ${moveToUci(m)} did not restore after ${path.join(' ')}`);
    assert.equal(evaluate(pos), evalBefore);
  }
  // null move round trip
  if (!pos.inCheck()) {
    pos.makeNull();
    verifyNode(pos, [...path, '(null)']);
    pos.unmakeNull();
    assert.ok(sameState(before, pos.snapshot()), 'null move restore');
  }
  return nodes;
}

const POSITIONS = [
  ['startpos', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 4, 197281],
  ['kiwipete', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -', 3, 97862],
  ['pos3', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -', 4, 43238],
  ['pos4', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
  ['pos5', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', 3, 62379],
];

for (const [name, fen, depth, expected] of POSITIONS) {
  test(`self-check perft ${name} depth ${depth}`, () => {
    const pos = parseFen(fen);
    assert.equal(selfCheck(pos, depth), expected);
  });
}
