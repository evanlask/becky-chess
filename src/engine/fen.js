// FEN parsing (with validation and sanitizing) and serialization.

import {
  PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, WK, WQ, BK, BQ, TYPE_CHARS, sqName, parseSquare,
} from './constants.js';
import { Position } from './position.js';

const PIECE_FROM_CHAR = {
  P: PAWN, N: KNIGHT, B: BISHOP, R: ROOK, Q: QUEEN, K: KING,
  p: PAWN | 8, n: KNIGHT | 8, b: BISHOP | 8, r: ROOK | 8, q: QUEEN | 8, k: KING | 8,
};

function fail(msg, fen) {
  throw new Error(`Invalid FEN (${msg}): ${fen}`);
}

/**
 * Parse a FEN into a new Position. Throws Error on invalid input.
 * Impossible castling rights and en passant squares without a capturing pawn
 * are silently removed.
 */
export function parseFen(fen) {
  if (typeof fen !== 'string') fail('not a string', fen);
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4 || parts.length > 6) fail('expected 4-6 fields', fen);
  const [placement, sideStr, castleStr, epStr] = parts;
  const halfStr = parts[4] ?? '0';
  const fullStr = parts[5] ?? '1';

  const board = new Int8Array(128);
  const rows = placement.split('/');
  if (rows.length !== 8) fail('expected 8 ranks', fen);
  const kings = [0, 0];
  for (let i = 0; i < 8; i++) {
    const rank = 7 - i;
    let file = 0;
    for (const ch of rows[i]) {
      if (ch >= '1' && ch <= '8') {
        file += ch.charCodeAt(0) - 48;
      } else {
        const p = PIECE_FROM_CHAR[ch];
        if (p === undefined) fail(`bad piece '${ch}'`, fen);
        if (file > 7) fail('rank too long', fen);
        if ((p & 7) === PAWN && (rank === 0 || rank === 7)) fail('pawn on first/last rank', fen);
        if ((p & 7) === KING) kings[p >> 3]++;
        board[rank * 16 + file] = p;
        file++;
      }
      if (file > 8) fail('rank too long', fen);
    }
    if (file !== 8) fail('rank has wrong length', fen);
  }
  if (kings[0] !== 1 || kings[1] !== 1) fail('each side needs exactly one king', fen);

  if (sideStr !== 'w' && sideStr !== 'b') fail('bad side to move', fen);
  const side = sideStr === 'w' ? 0 : 1;

  let castle = 0;
  if (castleStr !== '-') {
    if (!/^[KQkq]{1,4}$/.test(castleStr)) fail('bad castling field', fen);
    for (const ch of castleStr) {
      const bit = { K: WK, Q: WQ, k: BK, q: BQ }[ch];
      if (castle & bit) fail('repeated castling flag', fen);
      castle |= bit;
    }
  }
  // Sanitize castling rights: king and rook must be on their home squares.
  if (board[0x04] !== KING) castle &= ~(WK | WQ);
  if (board[0x07] !== ROOK) castle &= ~WK;
  if (board[0x00] !== ROOK) castle &= ~WQ;
  if (board[0x74] !== (KING | 8)) castle &= ~(BK | BQ);
  if (board[0x77] !== (ROOK | 8)) castle &= ~BK;
  if (board[0x70] !== (ROOK | 8)) castle &= ~BQ;

  let ep = -1;
  if (epStr !== '-') {
    const sq = parseSquare(epStr);
    if (sq < 0) fail('bad en passant square', fen);
    ep = sq;
    // Sanitize: correct rank, empty square and origin, the double-pushed pawn
    // in place, and at least one of our pawns able to capture.
    const r = sq >> 4;
    const us = side;
    const them = side ^ 1;
    const behind = us === 0 ? sq - 16 : sq + 16; // where the enemy pawn stands
    const origin = us === 0 ? sq + 16 : sq - 16;
    const ok = r === (us === 0 ? 5 : 2) &&
      board[sq] === 0 && board[origin] === 0 &&
      board[behind] === (PAWN | (them << 3)) &&
      ((!((behind - 1) & 0x88) && board[behind - 1] === (PAWN | (us << 3))) ||
       (!((behind + 1) & 0x88) && board[behind + 1] === (PAWN | (us << 3))));
    if (!ok) ep = -1;
  }

  if (!/^\d+$/.test(halfStr)) fail('bad halfmove clock', fen);
  if (!/^\d+$/.test(fullStr)) fail('bad fullmove number', fen);
  const halfmove = parseInt(halfStr, 10);
  const fullmove = Math.max(1, parseInt(fullStr, 10));

  const pos = new Position();
  pos.setup(board, side, castle, ep, halfmove, fullmove);
  // The side not to move must not be in check (its king could be captured).
  if (pos.isAttacked(pos.kings[side ^ 1], side)) fail('side not to move is in check', fen);
  return pos;
}

export function placementString(pos) {
  const b = pos.board;
  let out = '';
  for (let r = 7; r >= 0; r--) {
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = b[r * 16 + f];
      if (!p) {
        empty++;
        continue;
      }
      if (empty) {
        out += empty;
        empty = 0;
      }
      const ch = TYPE_CHARS[p & 7];
      out += p & 8 ? ch : ch.toUpperCase();
    }
    if (empty) out += empty;
    if (r) out += '/';
  }
  return out;
}

export function castleString(c) {
  let s = '';
  if (c & WK) s += 'K';
  if (c & WQ) s += 'Q';
  if (c & BK) s += 'k';
  if (c & BQ) s += 'q';
  return s || '-';
}

export function toFen(pos) {
  return [
    placementString(pos),
    pos.side === 0 ? 'w' : 'b',
    castleString(pos.castle),
    pos.ep === -1 ? '-' : sqName(pos.ep),
    pos.halfmove,
    pos.fullmove,
  ].join(' ');
}
