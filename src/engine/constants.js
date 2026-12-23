// Shared constants and helpers for the Becky Chess engine.
// Board: 0x88, square = rank * 16 + file, a1 = 0, h8 = 0x77.
// Piece codes: type (1..6) | color << 3  (white = 0, black = 8).

export const WHITE = 0;
export const BLACK = 1;

export const EMPTY = 0;
export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// Move packing: from | to << 7 | promo << 14 | flags << 17
export const F_CAPTURE = 1;
export const F_EP = 2;
export const F_DOUBLE = 4;
export const F_CASTLE = 8;
export const F_PROMO = 16;

export const M_CAPTURE = F_CAPTURE << 17;
export const M_EP = F_EP << 17;
export const M_DOUBLE = F_DOUBLE << 17;
export const M_CASTLE = F_CASTLE << 17;
export const M_PROMO = F_PROMO << 17;

export function encodeMove(from, to, promo, flags) {
  return from | (to << 7) | (promo << 14) | (flags << 17);
}
export const moveFrom = (m) => m & 127;
export const moveTo = (m) => (m >> 7) & 127;
export const movePromo = (m) => (m >> 14) & 7;
export const moveFlags = (m) => m >>> 17;

// Castling rights bits
export const WK = 1;
export const WQ = 2;
export const BK = 4;
export const BQ = 8;

// rights &= CASTLE_MASK[from] & CASTLE_MASK[to]
export const CASTLE_MASK = new Int8Array(128).fill(15);
CASTLE_MASK[0x00] = 15 & ~WQ; // a1
CASTLE_MASK[0x07] = 15 & ~WK; // h1
CASTLE_MASK[0x04] = 15 & ~(WK | WQ); // e1
CASTLE_MASK[0x70] = 15 & ~BQ; // a8
CASTLE_MASK[0x77] = 15 & ~BK; // h8
CASTLE_MASK[0x74] = 15 & ~(BK | BQ); // e8

export const TYPE_CHARS = ' pnbrqk';
export const PIECE_VALUE_SIMPLE = [0, 1, 3, 3, 5, 9, 0];

export function sqName(sq) {
  return 'abcdefgh'[sq & 7] + ((sq >> 4) + 1);
}

export function parseSquare(s) {
  if (typeof s !== 'string' || s.length !== 2) return -1;
  const f = s.charCodeAt(0) - 97;
  const r = s.charCodeAt(1) - 49;
  if (f < 0 || f > 7 || r < 0 || r > 7) return -1;
  return r * 16 + f;
}

export function moveToUci(m) {
  const p = movePromo(m);
  return sqName(moveFrom(m)) + sqName(moveTo(m)) + (p ? TYPE_CHARS[p] : '');
}

export function onBoard(sq) {
  return (sq & 0x88) === 0;
}
