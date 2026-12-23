// Pseudo-legal move generation into a caller-supplied Int32Array.
// Castling is generated only when the king is not in check and does not pass
// through an attacked square; the destination square is checked by the
// caller's lazy legality test (make + leftInCheck).

import {
  PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING,
  F_CAPTURE, F_EP, F_DOUBLE, F_CASTLE, F_PROMO,
  WK, WQ, BK, BQ,
} from './constants.js';
import { KNIGHT_OFFSETS, KING_OFFSETS, BISHOP_OFFSETS, ROOK_OFFSETS } from './position.js';

const CAP = F_CAPTURE << 17;
const EPF = (F_CAPTURE | F_EP) << 17;
const DBL = F_DOUBLE << 17;
const CST = F_CASTLE << 17;
const PRO = F_PROMO << 17;
const PROCAP = (F_PROMO | F_CAPTURE) << 17;

/**
 * @param {Position} pos
 * @param {Int32Array} buf
 * @param {number} n start index
 * @param {boolean} capsOnly captures and (queen) promotions only
 * @returns {number} end index
 */
export function generateMoves(pos, buf, n, capsOnly) {
  const b = pos.board;
  const us = pos.side;
  const ep = pos.ep;
  const fwd = us === 0 ? 16 : -16;
  const startRank = us === 0 ? 1 : 6;
  const promoRank = us === 0 ? 6 : 1;
  for (let sq = 0; sq < 120; sq++) {
    if (sq & 0x88) {
      sq += 7;
      continue;
    }
    const p = b[sq];
    if (p === 0 || p >> 3 !== us) continue;
    const t = p & 7;
    if (t === PAWN) {
      const r = sq >> 4;
      const to = sq + fwd;
      if (b[to] === 0) {
        if (r === promoRank) {
          const base = sq | (to << 7) | PRO;
          buf[n++] = base | (QUEEN << 14);
          if (!capsOnly) {
            buf[n++] = base | (KNIGHT << 14);
            buf[n++] = base | (ROOK << 14);
            buf[n++] = base | (BISHOP << 14);
          }
        } else if (!capsOnly) {
          buf[n++] = sq | (to << 7);
          if (r === startRank && b[to + fwd] === 0) buf[n++] = sq | ((to + fwd) << 7) | DBL;
        }
      }
      for (let k = -1; k <= 1; k += 2) {
        const c = to + k;
        if (c & 0x88) continue;
        const q = b[c];
        if (q !== 0) {
          if (q >> 3 === us) continue;
          if (r === promoRank) {
            const base = sq | (c << 7) | PROCAP;
            buf[n++] = base | (QUEEN << 14);
            if (!capsOnly) {
              buf[n++] = base | (KNIGHT << 14);
              buf[n++] = base | (ROOK << 14);
              buf[n++] = base | (BISHOP << 14);
            }
          } else {
            buf[n++] = sq | (c << 7) | CAP;
          }
        } else if (c === ep) {
          buf[n++] = sq | (c << 7) | EPF;
        }
      }
    } else if (t === KNIGHT || t === KING) {
      const offs = t === KNIGHT ? KNIGHT_OFFSETS : KING_OFFSETS;
      for (let i = 0; i < 8; i++) {
        const to = sq + offs[i];
        if (to & 0x88) continue;
        const q = b[to];
        if (q === 0) {
          if (!capsOnly) buf[n++] = sq | (to << 7);
        } else if (q >> 3 !== us) {
          buf[n++] = sq | (to << 7) | CAP;
        }
      }
      if (t === KING && !capsOnly) n = genCastles(pos, buf, n, sq);
    } else {
      // sliders
      if (t !== ROOK) n = slide(b, buf, n, sq, us, BISHOP_OFFSETS, capsOnly);
      if (t !== BISHOP) n = slide(b, buf, n, sq, us, ROOK_OFFSETS, capsOnly);
    }
  }
  return n;
}

function slide(b, buf, n, sq, us, dirs, capsOnly) {
  for (let i = 0; i < 4; i++) {
    const d = dirs[i];
    let to = sq + d;
    while (!(to & 0x88)) {
      const q = b[to];
      if (q === 0) {
        if (!capsOnly) buf[n++] = sq | (to << 7);
      } else {
        if (q >> 3 !== us) buf[n++] = sq | (to << 7) | CAP;
        break;
      }
      to += d;
    }
  }
  return n;
}

function genCastles(pos, buf, n, sq) {
  const b = pos.board;
  const c = pos.castle;
  if (pos.side === 0) {
    if (sq !== 0x04 || !(c & (WK | WQ))) return n;
    if (c & WK && b[5] === 0 && b[6] === 0 && b[7] === ROOK &&
        !pos.isAttacked(4, 1) && !pos.isAttacked(5, 1)) {
      buf[n++] = 4 | (6 << 7) | CST;
    }
    if (c & WQ && b[3] === 0 && b[2] === 0 && b[1] === 0 && b[0] === ROOK &&
        !pos.isAttacked(4, 1) && !pos.isAttacked(3, 1)) {
      buf[n++] = 4 | (2 << 7) | CST;
    }
  } else {
    if (sq !== 0x74 || !(c & (BK | BQ))) return n;
    if (c & BK && b[0x75] === 0 && b[0x76] === 0 && b[0x77] === (ROOK | 8) &&
        !pos.isAttacked(0x74, 0) && !pos.isAttacked(0x75, 0)) {
      buf[n++] = 0x74 | (0x76 << 7) | CST;
    }
    if (c & BQ && b[0x73] === 0 && b[0x72] === 0 && b[0x71] === 0 && b[0x70] === (ROOK | 8) &&
        !pos.isAttacked(0x74, 0) && !pos.isAttacked(0x73, 0)) {
      buf[n++] = 0x74 | (0x72 << 7) | CST;
    }
  }
  return n;
}

/** Fully legal moves as packed ints (allocates; not for hot paths). */
export function legalMoveList(pos) {
  const buf = new Int32Array(320);
  const n = generateMoves(pos, buf, 0, false);
  const out = [];
  for (let i = 0; i < n; i++) {
    const m = buf[i];
    pos.make(m);
    if (!pos.leftInCheck()) out.push(m);
    pos.unmake();
  }
  return out;
}

/** Does the side to move have at least one legal move? */
export function hasLegalMove(pos, buf, start) {
  const n = generateMoves(pos, buf, start, false);
  for (let i = start; i < n; i++) {
    pos.make(buf[i]);
    const bad = pos.leftInCheck();
    pos.unmake();
    if (!bad) return true;
  }
  return false;
}

