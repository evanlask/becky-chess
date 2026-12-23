// 0x88 position with incremental Zobrist hash and PeSTO sums, and a typed-array
// undo stack. make() does not test legality; callers check leftInCheck().

import {
  PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING,
  F_CAPTURE, F_EP, F_DOUBLE, F_CASTLE, CASTLE_MASK,
} from './constants.js';
import {
  Z_PIECE_LO, Z_PIECE_HI, Z_CASTLE_LO, Z_CASTLE_HI, Z_EP_LO, Z_EP_HI, Z_SIDE_LO, Z_SIDE_HI,
} from './zobrist.js';
import { MG_TABLE, EG_TABLE, PHASE_INC, computeEvalTerms } from './eval.js';

const U = 10; // undo fields per entry
// 0 move, 1 captured, 2 castle, 3 ep, 4 halfmove, 5 hashLo, 6 hashHi, 7 mg, 8 eg, 9 phase

export const KNIGHT_OFFSETS = [33, 31, 18, 14, -14, -18, -31, -33];
export const KING_OFFSETS = [1, -1, 16, -16, 15, 17, -15, -17];
export const BISHOP_OFFSETS = [15, 17, -15, -17];
export const ROOK_OFFSETS = [1, -1, 16, -16];

export class Position {
  constructor() {
    this.board = new Int8Array(128);
    this.side = 0;
    this.castle = 0;
    this.ep = -1;
    this.halfmove = 0;
    this.fullmove = 1;
    this.kings = new Int8Array(2);
    this.counts = new Int8Array(16);
    this.hlo = 0;
    this.hhi = 0;
    this.mg = 0;
    this.eg = 0;
    this.phase = 0;
    this.cap = 1024;
    this.undo = new Int32Array(this.cap * U);
    this.sp = 0;
  }

  /** Load from already-validated fields (see fen.js). */
  setup(board, side, castle, ep, halfmove, fullmove) {
    this.board.set(board);
    this.side = side;
    this.castle = castle;
    this.ep = ep;
    this.halfmove = halfmove;
    this.fullmove = fullmove;
    this.sp = 0;
    this.counts.fill(0);
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88) continue;
      const p = this.board[sq];
      if (!p) continue;
      this.counts[p]++;
      if ((p & 7) === KING) this.kings[p >> 3] = sq;
    }
    this.refreshDerived();
  }

  refreshDerived() {
    const h = this.computeHash();
    this.hlo = h.lo;
    this.hhi = h.hi;
    const e = computeEvalTerms(this.board);
    this.mg = e.mg;
    this.eg = e.eg;
    this.phase = e.phase;
  }

  computeHash() {
    let lo = 0;
    let hi = 0;
    const b = this.board;
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88) continue;
      const p = b[sq];
      if (p) {
        lo ^= Z_PIECE_LO[p * 128 + sq];
        hi ^= Z_PIECE_HI[p * 128 + sq];
      }
    }
    lo ^= Z_CASTLE_LO[this.castle];
    hi ^= Z_CASTLE_HI[this.castle];
    if (this.ep !== -1) {
      lo ^= Z_EP_LO[this.ep & 7];
      hi ^= Z_EP_HI[this.ep & 7];
    }
    if (this.side === 1) {
      lo ^= Z_SIDE_LO;
      hi ^= Z_SIDE_HI;
    }
    return { lo, hi };
  }

  grow() {
    const n = new Int32Array(this.undo.length * 2);
    n.set(this.undo);
    this.undo = n;
    this.cap *= 2;
  }

  isAttacked(sq, by) {
    const b = this.board;
    const c = by << 3;
    let s;
    if (by === 0) {
      s = sq - 15;
      if (!(s & 0x88) && b[s] === PAWN) return true;
      s = sq - 17;
      if (!(s & 0x88) && b[s] === PAWN) return true;
    } else {
      s = sq + 15;
      if (!(s & 0x88) && b[s] === (PAWN | 8)) return true;
      s = sq + 17;
      if (!(s & 0x88) && b[s] === (PAWN | 8)) return true;
    }
    const kn = KNIGHT | c;
    for (let i = 0; i < 8; i++) {
      s = sq + KNIGHT_OFFSETS[i];
      if (!(s & 0x88) && b[s] === kn) return true;
    }
    const kg = KING | c;
    for (let i = 0; i < 8; i++) {
      s = sq + KING_OFFSETS[i];
      if (!(s & 0x88) && b[s] === kg) return true;
    }
    const bq = BISHOP | c;
    const qq = QUEEN | c;
    for (let i = 0; i < 4; i++) {
      const d = BISHOP_OFFSETS[i];
      s = sq + d;
      while (!(s & 0x88)) {
        const p = b[s];
        if (p) {
          if (p === bq || p === qq) return true;
          break;
        }
        s += d;
      }
    }
    const rq = ROOK | c;
    for (let i = 0; i < 4; i++) {
      const d = ROOK_OFFSETS[i];
      s = sq + d;
      while (!(s & 0x88)) {
        const p = b[s];
        if (p) {
          if (p === rq || p === qq) return true;
          break;
        }
        s += d;
      }
    }
    return false;
  }

  /** Is the side to move in check? */
  inCheck() {
    return this.isAttacked(this.kings[this.side], this.side ^ 1);
  }

  /** After make(): did the mover leave its own king attacked? */
  leftInCheck() {
    const mover = this.side ^ 1;
    return this.isAttacked(this.kings[mover], this.side);
  }

  make(m) {
    if (this.sp >= this.cap) this.grow();
    const b = this.board;
    const u = this.undo;
    const o = this.sp * U;
    const from = m & 127;
    const to = (m >> 7) & 127;
    const promo = (m >> 14) & 7;
    const flags = m >>> 17;
    const us = this.side;
    const piece = b[from];
    let lo = this.hlo;
    let hi = this.hhi;
    let mg = this.mg;
    let eg = this.eg;
    u[o] = m;
    u[o + 2] = this.castle;
    u[o + 3] = this.ep;
    u[o + 4] = this.halfmove;
    u[o + 5] = lo;
    u[o + 6] = hi;
    u[o + 7] = mg;
    u[o + 8] = eg;
    u[o + 9] = this.phase;
    this.sp++;

    let captured = 0;
    if (flags & F_CAPTURE) {
      const cs = flags & F_EP ? (us === 0 ? to - 16 : to + 16) : to;
      captured = b[cs];
      b[cs] = 0;
      const k = captured * 128 + cs;
      lo ^= Z_PIECE_LO[k];
      hi ^= Z_PIECE_HI[k];
      mg -= MG_TABLE[k];
      eg -= EG_TABLE[k];
      this.phase -= PHASE_INC[captured];
      this.counts[captured]--;
    }
    u[o + 1] = captured;

    b[from] = 0;
    let placed = piece;
    if (promo) {
      placed = promo | (us << 3);
      this.counts[piece]--;
      this.counts[placed]++;
      this.phase += PHASE_INC[placed];
    }
    b[to] = placed;
    const kf = piece * 128 + from;
    const kt = placed * 128 + to;
    lo ^= Z_PIECE_LO[kf] ^ Z_PIECE_LO[kt];
    hi ^= Z_PIECE_HI[kf] ^ Z_PIECE_HI[kt];
    mg += MG_TABLE[kt] - MG_TABLE[kf];
    eg += EG_TABLE[kt] - EG_TABLE[kf];

    if ((piece & 7) === KING) {
      this.kings[us] = to;
      if (flags & F_CASTLE) {
        let rf;
        let rt;
        if (to > from) {
          rf = from + 3;
          rt = from + 1;
        } else {
          rf = from - 4;
          rt = from - 1;
        }
        const rook = ROOK | (us << 3);
        b[rf] = 0;
        b[rt] = rook;
        const a = rook * 128 + rf;
        const z = rook * 128 + rt;
        lo ^= Z_PIECE_LO[a] ^ Z_PIECE_LO[z];
        hi ^= Z_PIECE_HI[a] ^ Z_PIECE_HI[z];
        mg += MG_TABLE[z] - MG_TABLE[a];
        eg += EG_TABLE[z] - EG_TABLE[a];
      }
    }

    const oc = this.castle;
    const nc = oc & CASTLE_MASK[from] & CASTLE_MASK[to];
    if (nc !== oc) {
      lo ^= Z_CASTLE_LO[oc] ^ Z_CASTLE_LO[nc];
      hi ^= Z_CASTLE_HI[oc] ^ Z_CASTLE_HI[nc];
      this.castle = nc;
    }

    if (this.ep !== -1) {
      lo ^= Z_EP_LO[this.ep & 7];
      hi ^= Z_EP_HI[this.ep & 7];
      this.ep = -1;
    }
    if (flags & F_DOUBLE) {
      // Only record an en passant square when an enemy pawn stands beside us.
      const ep = PAWN | ((us ^ 1) << 3);
      if ((!((to - 1) & 0x88) && b[to - 1] === ep) || (!((to + 1) & 0x88) && b[to + 1] === ep)) {
        const e = (from + to) >> 1;
        this.ep = e;
        lo ^= Z_EP_LO[e & 7];
        hi ^= Z_EP_HI[e & 7];
      }
    }

    this.halfmove = (piece & 7) === PAWN || captured ? 0 : this.halfmove + 1;
    if (us === 1) this.fullmove++;
    this.side = us ^ 1;
    this.hlo = lo ^ Z_SIDE_LO;
    this.hhi = hi ^ Z_SIDE_HI;
    this.mg = mg;
    this.eg = eg;
  }

  unmake() {
    this.sp--;
    const u = this.undo;
    const o = this.sp * U;
    const b = this.board;
    const m = u[o];
    const captured = u[o + 1];
    this.castle = u[o + 2];
    this.ep = u[o + 3];
    this.halfmove = u[o + 4];
    this.hlo = u[o + 5];
    this.hhi = u[o + 6];
    this.mg = u[o + 7];
    this.eg = u[o + 8];
    this.phase = u[o + 9];
    const us = this.side ^ 1;
    this.side = us;
    if (us === 1) this.fullmove--;
    const from = m & 127;
    const to = (m >> 7) & 127;
    const promo = (m >> 14) & 7;
    const flags = m >>> 17;
    let piece = b[to];
    if (promo) {
      this.counts[piece]--;
      piece = PAWN | (us << 3);
      this.counts[piece]++;
    }
    b[from] = piece;
    b[to] = 0;
    if (captured) {
      const cs = flags & F_EP ? (us === 0 ? to - 16 : to + 16) : to;
      b[cs] = captured;
      this.counts[captured]++;
    }
    if ((piece & 7) === KING) {
      this.kings[us] = from;
      if (flags & F_CASTLE) {
        const rook = ROOK | (us << 3);
        if (to > from) {
          b[from + 1] = 0;
          b[from + 3] = rook;
        } else {
          b[from - 1] = 0;
          b[from - 4] = rook;
        }
      }
    }
  }

  makeNull() {
    if (this.sp >= this.cap) this.grow();
    const u = this.undo;
    const o = this.sp * U;
    u[o] = 0;
    u[o + 1] = 0;
    u[o + 2] = this.castle;
    u[o + 3] = this.ep;
    u[o + 4] = this.halfmove;
    u[o + 5] = this.hlo;
    u[o + 6] = this.hhi;
    u[o + 7] = this.mg;
    u[o + 8] = this.eg;
    u[o + 9] = this.phase;
    this.sp++;
    let lo = this.hlo ^ Z_SIDE_LO;
    let hi = this.hhi ^ Z_SIDE_HI;
    if (this.ep !== -1) {
      lo ^= Z_EP_LO[this.ep & 7];
      hi ^= Z_EP_HI[this.ep & 7];
      this.ep = -1;
    }
    this.hlo = lo;
    this.hhi = hi;
    this.halfmove = 0; // repetition scans never cross a null move
    this.side ^= 1;
  }

  unmakeNull() {
    this.sp--;
    const u = this.undo;
    const o = this.sp * U;
    this.ep = u[o + 3];
    this.halfmove = u[o + 4];
    this.hlo = u[o + 5];
    this.hhi = u[o + 6];
    this.side ^= 1;
  }

  /** Any earlier occurrence of this position since the last irreversible move. */
  isRepetition() {
    const u = this.undo;
    const lo = this.hlo;
    const hi = this.hhi;
    let i = this.sp - 2;
    const stop = Math.max(0, this.sp - this.halfmove);
    for (; i >= stop; i -= 2) {
      const o = i * U;
      if (u[o + 5] === lo && u[o + 6] === hi) return true;
    }
    return false;
  }

  /** Neither side can possibly mate (cheap subset used inside the search). */
  isMaterialDraw() {
    const c = this.counts;
    if (c[PAWN] || c[PAWN | 8] || c[ROOK] || c[ROOK | 8] || c[QUEEN] || c[QUEEN | 8]) return false;
    const minors = c[KNIGHT] + c[KNIGHT | 8] + c[BISHOP] + c[BISHOP | 8];
    return minors <= 1;
  }

  hasNonPawnMaterial(side) {
    const c = this.counts;
    const s = side << 3;
    return c[KNIGHT | s] + c[BISHOP | s] + c[ROOK | s] + c[QUEEN | s] > 0;
  }

  /** The move most recently made (0 if none / null move). */
  lastMove() {
    return this.sp > 0 ? this.undo[(this.sp - 1) * U] : 0;
  }

  /** Exact state snapshot, for tests. */
  snapshot() {
    return {
      board: Array.from(this.board),
      side: this.side,
      castle: this.castle,
      ep: this.ep,
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      kings: Array.from(this.kings),
      counts: Array.from(this.counts),
      hlo: this.hlo,
      hhi: this.hhi,
      mg: this.mg,
      eg: this.eg,
      phase: this.phase,
      sp: this.sp,
    };
  }
}
