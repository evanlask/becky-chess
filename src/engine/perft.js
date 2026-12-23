// Perft (move-path enumeration) for testing move generation.

import { generateMoves } from './movegen.js';
import { moveToUci } from './constants.js';

const PER_PLY = 320;

export function perft(pos, depth) {
  const buf = new Int32Array(PER_PLY * (depth + 1));
  return perftRec(pos, depth, buf, 0);
}

function perftRec(pos, depth, buf, ply) {
  if (depth === 0) return 1;
  const start = ply * PER_PLY;
  const end = generateMoves(pos, buf, start, false);
  let nodes = 0;
  for (let i = start; i < end; i++) {
    pos.make(buf[i]);
    if (!pos.leftInCheck()) nodes += depth === 1 ? 1 : perftRec(pos, depth - 1, buf, ply + 1);
    pos.unmake();
  }
  return nodes;
}

/** Per-root-move counts, keyed by UCI (handy for debugging). */
export function divide(pos, depth) {
  const buf = new Int32Array(PER_PLY * (depth + 1));
  const end = generateMoves(pos, buf, 0, false);
  const out = {};
  for (let i = 0; i < end; i++) {
    const m = buf[i];
    pos.make(m);
    if (!pos.leftInCheck()) out[moveToUci(m)] = depth <= 1 ? 1 : perftRec(pos, depth - 1, buf, 1);
    pos.unmake();
  }
  return out;
}
