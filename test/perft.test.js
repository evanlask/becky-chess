import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFen } from '../src/engine/fen.js';
import { perft } from '../src/engine/perft.js';

// Reference counts: Chess Programming Wiki "Perft Results".
const SUITE = [
  ['startpos', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [20, 400, 8902, 197281, 4865609]],
  ['kiwipete', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -', [48, 2039, 97862, 4085603]],
  ['pos3', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -', [14, 191, 2812, 43238, 674624]],
  ['pos4', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467, 422333]],
  ['pos4-mirrored', 'r2q1rk1/pP1p2pp/Q4n2/bbp1p3/Np6/1B3NBn/pPPP1PPP/R3K2R b KQ - 0 1', [6, 264, 9467, 422333]],
  ['pos5', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379, 2103487]],
];

for (const [name, fen, counts] of SUITE) {
  test(`perft ${name}`, () => {
    const pos = parseFen(fen);
    counts.forEach((expected, i) => {
      assert.equal(perft(pos, i + 1), expected, `${name} depth ${i + 1}`);
    });
  });
}

const DEEP = [
  ['kiwipete d5', SUITE[1][1], 5, 193690690],
  ['pos4 d5', SUITE[3][1], 5, 15833292],
];
for (const [name, fen, depth, expected] of DEEP) {
  test(`perft deep ${name}`, { skip: !process.env.PERFT_DEEP && 'set PERFT_DEEP=1' }, () => {
    assert.equal(perft(parseFen(fen), depth), expected);
  });
}
