import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Game, search, START_FEN, LEVEL_COUNT } from '../src/engine/index.js';
import { parseFen, toFen } from '../src/engine/fen.js';
import { legalMoveList } from '../src/engine/movegen.js';
import { makeRng } from '../src/engine/zobrist.js';
import { moveToUci } from '../src/engine/constants.js';

const LEVELS = [1, 2, 3, 4, 5];
const STRONG = [4, 5, 'hint'];

/** Swap colours and mirror ranks (a FEN for the same problem with the other side to move). */
function flipFen(fen) {
  const [placement, side, castle, ep, hm, fm] = fen.split(' ');
  const swap = (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase());
  const p = placement.split('/').reverse().map((r) => [...r].map((c) => (/[a-z]/i.test(c) ? swap(c) : c)).join('')).join('/');
  const cs = castle === '-' ? '-' : [...castle].map(swap).sort((a, b) => 'KQkq'.indexOf(a) - 'KQkq'.indexOf(b)).join('');
  const e = ep === '-' ? '-' : ep[0] + (9 - Number(ep[1]));
  return [p, side === 'w' ? 'b' : 'w', cs, e, hm, fm].join(' ');
}

/** True if every reply to `uci` allows a mate in one (or uci mates immediately). */
function forcesMateInTwo(fen, uci) {
  const g = new Game(fen);
  assert.ok(g.move(uci), `${uci} legal`);
  if (g.status().reason === 'checkmate') return true;
  const replies = g.legalMoves();
  if (!replies.length) return false; // stalemate
  for (const r of replies) {
    g.move(r.uci);
    const mates = g.legalMoves().some((m) => m.mate);
    g.undo();
    if (!mates) return false;
  }
  return true;
}

describe('mates', () => {
  test('mate in 1: Rd8#', () => {
    for (const level of STRONG) {
      const r = search({ startFen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', level, nodeLimit: 50000, seed: 1 });
      assert.equal(r.uci, 'd1d8', `level ${level}`);
      assert.equal(r.mate, 1);
    }
  });

  test('mate in 1: Qxf7# (scholar)', () => {
    const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    for (const level of STRONG) {
      const r = search({ startFen: fen, level, nodeLimit: 50000, seed: 2 });
      assert.equal(r.uci, 'h5f7', `level ${level}`);
      assert.ok(forcesMateInTwo(fen, r.uci));
    }
  });

  // Mate in 2 (1.Nf6+ gxf6 2.Bxf7#). Verified exhaustively below: no mate in 1
  // exists and the key forces mate in 2; it's also checked colour-flipped.
  const M2 = 'r2qkb1r/pp2nppp/3p4/2pNN1B1/2BnP3/3P4/PPP2PPP/R2bK2R w KQkq - 1 10';
  for (const fen of [M2, flipFen(M2)]) {
    test(`mate in 2 property: ${fen}`, () => {
      const g = new Game(fen);
      assert.equal(g.legalMoves().filter((m) => m.mate).length, 0, 'genuinely not a mate in 1');
      const keys = g.legalMoves().filter((m) => forcesMateInTwo(fen, m.uci));
      assert.ok(keys.length >= 1, 'brute force finds a mate in 2');
      for (const level of STRONG) {
        const r = search({ startFen: fen, level, nodeLimit: 200000, seed: 7 });
        assert.ok(forcesMateInTwo(fen, r.uci), `level ${level} chose ${r.uci}`);
        assert.equal(r.mate, 2, `level ${level} reports mate in 2`);
      }
    });
  }

  test('being mated is reported as negative mate', () => {
    // Black to move (Kh7, a6, a5): every move allows Rh1#.
    const fen = '7k/p4K2/8/8/8/8/8/R7 b - - 0 1';
    const g = new Game(fen);
    assert.equal(g.legalMoves().length, 3);
    for (const m of g.legalMoves()) {
      g.move(m.uci);
      assert.ok(g.legalMoves().some((x) => x.mate), `after ${m.san}`);
      g.undo();
    }
    for (const level of STRONG) {
      const r = search({ startFen: fen, level, nodeLimit: 100000, seed: 1 });
      assert.equal(r.mate, -1, `level ${level}`);
      assert.ok(r.score < -29000);
    }
  });
});

describe('search API', () => {
  test('no legal moves -> null; single legal move -> immediate', () => {
    const mate = search({ startFen: START_FEN, moves: ['f2f3', 'e7e5', 'g2g4', 'd8h4'], level: 5, seed: 1 });
    assert.equal(mate.uci, null);
    assert.equal(mate.mate, 0);
    const stale = search({ startFen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', level: 3, seed: 1 });
    assert.equal(stale.uci, null);
    assert.equal(stale.score, 0);
    const single = search({ startFen: '7k/p7/6Q1/P7/8/8/8/K7 b - - 0 1', level: 5, seed: 1 });
    assert.equal(single.uci, 'a7a6');
    assert.equal(single.nodes, 0);
    assert.equal(single.depth, 0);
  });

  test('illegal history throws; unknown level throws', () => {
    assert.throws(() => search({ startFen: START_FEN, moves: ['e2e5'], level: 1 }), /Illegal/);
    assert.throws(() => search({ startFen: START_FEN, moves: [], level: 9 }), /Unknown level/);
  });

  test('result shape, onInfo and maxDepth', () => {
    const infos = [];
    const r = search({ startFen: START_FEN, moves: ['e2e4'], level: 'hint', maxDepth: 5, seed: 3, onInfo: (i) => infos.push(i) });
    assert.equal(typeof r.uci, 'string');
    assert.ok(Number.isInteger(r.score));
    assert.equal(r.mate, null);
    assert.equal(r.depth, 5);
    assert.ok(r.nodes > 0);
    assert.ok(r.timeMs >= 0);
    assert.equal(r.pv[0], r.uci);
    assert.deepEqual(infos.map((i) => i.depth), [1, 2, 3, 4, 5]);
    for (const i of infos) assert.deepEqual(Object.keys(i).sort(), ['depth', 'mate', 'nodes', 'pv', 'score']);
  });

  test('LEVEL_COUNT is 5 and string levels work', () => {
    assert.equal(LEVEL_COUNT, 5);
    const r = search({ startFen: START_FEN, level: '2', seed: 1 });
    assert.ok(r.uci);
    const e = search({ startFen: START_FEN, level: 'eval', nodeLimit: 20000, seed: 1 });
    assert.ok(Math.abs(e.score) < 100);
  });

  test('time limit is respected', () => {
    const t = performance.now();
    const r = search({ startFen: 'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R2QK2R w KQ - 0 8', level: 5, timeMs: 200, seed: 1 });
    const el = performance.now() - t;
    assert.ok(r.uci);
    assert.ok(el < 400, `took ${el} ms`);
  });

  test('finds the perpetual check when lost (in-search repetition = draw)', () => {
    // White is down Q+2R vs Q but has Qg5+/Qf6+ forever.
    const r = search({ startFen: 'qr3rk1/5p1p/8/8/8/8/3Q1PPP/6K1 w - - 0 1', level: 'hint', nodeLimit: 300000, seed: 1 });
    assert.equal(r.uci, 'd2g5');
    assert.equal(r.score, 0);
  });

  test('fifty-move rule inside search', () => {
    // KQ v K would be winning, but the clock is at 99 and no mate in 1 exists.
    const r = search({ startFen: '8/8/8/4k3/8/8/8/3QK3 w - - 99 80', level: 'hint', nodeLimit: 50000, seed: 1 });
    assert.equal(r.score, 0);
  });
});

describe('determinism', () => {
  const fens = [
    START_FEN,
    'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R2QK2R w KQ - 0 8',
    'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  ];
  for (const level of [...LEVELS, 'hint', 'eval']) {
    test(`same seed + nodeLimit -> same move (level ${level})`, () => {
      for (const fen of fens) {
        const a = search({ startFen: fen, level, nodeLimit: 30000, seed: 1234 });
        // run something else in between to disturb TT/killers/history
        search({ startFen: fens[1], level: 5, nodeLimit: 20000, seed: 99 });
        const b = search({ startFen: fen, level, nodeLimit: 30000, seed: 1234 });
        assert.deepEqual({ ...a, timeMs: 0 }, { ...b, timeMs: 0 });
      }
    });
  }
  test('different seeds vary the low levels', () => {
    const picks = new Set();
    for (let s = 0; s < 30; s++) picks.add(search({ startFen: START_FEN, level: 1, seed: s }).uci);
    assert.ok(picks.size > 3, `only ${picks.size} distinct moves`);
  });
});

function randomPositions(count, seed) {
  const rng = makeRng(seed);
  const out = [];
  while (out.length < count) {
    const pos = parseFen(START_FEN);
    const len = Math.floor(rng() * 160);
    const moves = [];
    for (let i = 0; i < len; i++) {
      const legal = legalMoveList(pos);
      if (!legal.length || pos.halfmove >= 100) break;
      const m = legal[Math.floor(rng() * legal.length)];
      moves.push(moveToUci(m));
      pos.make(m);
    }
    out.push({ moves, fen: toFen(pos) });
  }
  return out;
}

test('level legality fuzz: 1000 random positions x 5 levels', () => {
  const positions = randomPositions(1000, 0xc0ffee);
  // plus a couple of guaranteed terminal positions
  positions.push({ moves: ['f2f3', 'e7e5', 'g2g4', 'd8h4'], fen: null });
  positions.push({ moves: [], fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', start: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1' });
  let terminal = 0;
  let checked = 0;
  positions.forEach((p, i) => {
    const startFen = p.start || START_FEN;
    const g = new Game(startFen);
    for (const m of p.moves) assert.ok(g.move(m));
    const legal = new Set(g.legalMoves().map((m) => m.uci));
    if (!legal.size) terminal++;
    for (const level of LEVELS) {
      // Levels 1-2 run to full depth; others are capped by nodes to keep this fast.
      const nodeLimit = level <= 2 ? undefined : 1500 + (i % 3) * 500;
      const r = search({ startFen, moves: p.moves, level, nodeLimit, seed: i });
      if (!legal.size) assert.equal(r.uci, null, `level ${level} at ${g.fen()}`);
      else assert.ok(legal.has(r.uci), `level ${level} returned ${r.uci} at ${g.fen()}`);
      checked++;
    }
  });
  assert.ok(terminal >= 2);
  assert.equal(checked, positions.length * LEVELS.length);
});

test('nodes-per-second benchmark', (t) => {
  const fens = [
    'r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R2QK2R w KQ - 0 8',
    'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
  ];
  let nodes = 0;
  let ms = 0;
  for (const fen of fens) {
    const r = search({ startFen: fen, level: 5, timeMs: 1000, seed: 1 });
    nodes += r.nodes;
    ms += r.timeMs;
  }
  const nps = Math.round(nodes / (ms / 1000));
  t.diagnostic(`search speed: ${nps} nodes/s (${nodes} nodes in ${ms} ms)`);
  console.log(`# search speed: ${nps} nodes/s`);
  if (nps < 500000) t.diagnostic('WARNING: below the 500k nps target');
  assert.ok(nps >= 200000, `${nps} nps is below the 200k floor`);
});
