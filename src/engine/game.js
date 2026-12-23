// Public game-rules API (see docs/engine-notes.md).

import {
  PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, START_FEN, TYPE_CHARS,
  M_CAPTURE, M_EP, M_DOUBLE, M_CASTLE, WK, WQ, BK, BQ,
  sqName, parseSquare, moveToUci, PIECE_VALUE_SIMPLE,
} from './constants.js';
import { parseFen, toFen, placementString, castleString } from './fen.js';
import { generateMoves, hasLegalMove } from './movegen.js';
import { moveSan } from './san.js';

export { START_FEN };

const COLOR = ['w', 'b'];
const UCI_RE = /^([a-h][1-8])([a-h][1-8])([qrbnQRBN])?$/;

function infoFor(pos, m, san, check, mate) {
  const from = m & 127;
  const to = (m >> 7) & 127;
  const promo = (m >> 14) & 7;
  const b = pos.board;
  const piece = b[from];
  const isEp = (m & M_EP) !== 0;
  const capSq = isEp ? (pos.side === 0 ? to - 16 : to + 16) : to;
  const captured = m & M_CAPTURE ? TYPE_CHARS[b[capSq] & 7] : null;
  let castle = null;
  let rookFrom = null;
  let rookTo = null;
  if (m & M_CASTLE) {
    castle = to > from ? 'K' : 'Q';
    rookFrom = sqName(to > from ? from + 3 : from - 4);
    rookTo = sqName(to > from ? from + 1 : from - 1);
  }
  return {
    from: sqName(from),
    to: sqName(to),
    uci: moveToUci(m),
    san,
    color: COLOR[piece >> 3],
    piece: TYPE_CHARS[piece & 7],
    captured,
    captureSquare: captured ? sqName(capSq) : null,
    promotion: promo ? TYPE_CHARS[promo] : null,
    castle,
    rookFrom,
    rookTo,
    doublePush: (m & M_DOUBLE) !== 0,
    enPassant: isEp,
    check,
    mate,
  };
}

function cloneInfo(i) {
  return { ...i };
}

export class Game {
  constructor(fen = START_FEN) {
    this.reset(fen);
  }

  reset(fen = START_FEN) {
    const pos = parseFen(fen); // throws on invalid input; state untouched
    this._pos = pos;
    this._buf = new Int32Array(320 * 2);
    this._startFen = toFen(pos);
    this._history = []; // { info, packed }
    this._keys = [];
    this._refresh();
    this._keys.push(this._key);
  }

  // Recompute legal moves (with SAN/check/mate) and the repetition key.
  _refresh() {
    const pos = this._pos;
    const buf = this._buf;
    const n = generateMoves(pos, buf, 0, false);
    const legal = [];
    for (let i = 0; i < n; i++) {
      const m = buf[i];
      pos.make(m);
      if (!pos.leftInCheck()) legal.push(m);
      pos.unmake();
    }
    const infos = [];
    let epLegal = false;
    for (const m of legal) {
      if (m & M_EP) epLegal = true;
      pos.make(m);
      const check = pos.inCheck();
      const mate = check && !hasLegalMove(pos, buf, 320);
      pos.unmake();
      infos.push(infoFor(pos, m, moveSan(pos, m, legal, check, mate), check, mate));
    }
    this._legal = legal;
    this._infos = infos;
    // Threefold key: placement, side, castling rights, and the en passant file
    // only when an en passant capture is actually legal.
    this._key = placementString(pos) + ' ' + COLOR[pos.side] + ' ' + castleString(pos.castle) +
      ' ' + (epLegal ? 'abcdefgh'[pos.ep & 7] : '-');
  }

  fen() {
    return toFen(this._pos);
  }

  startFen() {
    return this._startFen;
  }

  turn() {
    return COLOR[this._pos.side];
  }

  moveNumber() {
    return this._pos.fullmove;
  }

  get(square) {
    const sq = parseSquare(square);
    if (sq < 0) return null;
    const p = this._pos.board[sq];
    if (!p) return null;
    return { type: TYPE_CHARS[p & 7], color: COLOR[p >> 3] };
  }

  pieces() {
    const out = [];
    const b = this._pos.board;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const p = b[r * 16 + f];
        if (p) out.push({ square: sqName(r * 16 + f), type: TYPE_CHARS[p & 7], color: COLOR[p >> 3] });
      }
    }
    return out;
  }

  legalMoves() {
    return this._infos.map(cloneInfo);
  }

  legalMovesFrom(square) {
    return this._infos.filter((i) => i.from === square).map(cloneInfo);
  }

  leavesKingInCheck(from, to) {
    const f = parseSquare(from);
    const t = parseSquare(to);
    if (f < 0 || t < 0) return false;
    const pos = this._pos;
    const piece = pos.board[f];
    if (!piece || piece >> 3 !== pos.side) return false;
    for (const m of this._legal) {
      if ((m & 127) === f && ((m >> 7) & 127) === t) return false; // it is legal
    }
    const buf = this._buf;
    const n = generateMoves(pos, buf, 0, false);
    for (let i = 0; i < n; i++) {
      const m = buf[i];
      if ((m & 127) === f && ((m >> 7) & 127) === t) return true; // pseudo-legal, but illegal
    }
    // Castling out of, through, or into check: geometrically available but illegal.
    if ((piece & 7) === KING && Math.abs(t - f) === 2) {
      const b = pos.board;
      const w = pos.side === 0;
      const home = w ? 0x04 : 0x74;
      if (f !== home) return false;
      const rookCode = ROOK | (pos.side << 3);
      if (t === home + 2) {
        const right = w ? WK : BK;
        if (pos.castle & right && !b[home + 1] && !b[home + 2] && b[home + 3] === rookCode) return true;
      } else if (t === home - 2) {
        const right = w ? WQ : BQ;
        if (pos.castle & right && !b[home - 1] && !b[home - 2] && !b[home - 3] && b[home - 4] === rookCode) {
          return true;
        }
      }
    }
    return false;
  }

  _find(input) {
    let from;
    let to;
    let promo = '';
    if (typeof input === 'string') {
      const s = input.trim();
      const mm = UCI_RE.exec(s);
      if (mm) {
        from = mm[1];
        to = mm[2];
        promo = (mm[3] || '').toLowerCase();
      } else {
        // Convenience extra: accept SAN too.
        const clean = s.replace(/[+#!?]+$/, '').replace(/^0-0(-0)?$/, (x) => x.replace(/0/g, 'O'));
        const idx = this._infos.findIndex((i) => i.san.replace(/[+#]$/, '') === clean);
        return idx;
      }
    } else if (input && typeof input === 'object') {
      from = input.from;
      to = input.to;
      promo = input.promotion ? String(input.promotion).toLowerCase() : '';
    } else {
      return -1;
    }
    return this._infos.findIndex((i) => i.from === from && i.to === to && (i.promotion || '') === promo);
  }

  move(input) {
    const idx = this._find(input);
    if (idx < 0) return null;
    const m = this._legal[idx];
    const info = this._infos[idx];
    this._pos.make(m);
    this._history.push({ info, packed: m });
    this._refresh();
    this._keys.push(this._key);
    return cloneInfo(info);
  }

  undo() {
    if (!this._history.length) return null;
    const h = this._history.pop();
    this._pos.unmake();
    this._keys.pop();
    this._refresh();
    return cloneInfo(h.info);
  }

  history() {
    return this._history.map((h) => cloneInfo(h.info));
  }

  uciHistory() {
    return this._history.map((h) => h.info.uci);
  }

  inCheck() {
    return this._pos.inCheck();
  }

  kingSquare(color) {
    return sqName(this._pos.kings[color === 'b' ? 1 : 0]);
  }

  isInsufficientMaterial() {
    const b = this._pos.board;
    let knights = 0;
    let bishops = 0;
    let lightB = 0;
    for (let sq = 0; sq < 120; sq++) {
      if (sq & 0x88) {
        sq += 7;
        continue;
      }
      const t = b[sq] & 7;
      if (!t || t === KING) continue;
      if (t === PAWN || t === ROOK || t === QUEEN) return false;
      if (t === KNIGHT) knights++;
      else if (t === BISHOP) {
        bishops++;
        if (((sq & 7) + (sq >> 4)) & 1) lightB++;
      }
    }
    if (knights === 0) return lightB === 0 || lightB === bishops; // bishops all on one color (or none)
    return knights === 1 && bishops === 0;
  }

  repetitionCount() {
    const k = this._key;
    let c = 0;
    for (const x of this._keys) if (x === k) c++;
    return c;
  }

  status() {
    const inCheck = this._pos.inCheck();
    const base = { over: false, result: null, reason: null, winner: null, inCheck };
    if (this._legal.length === 0) {
      if (inCheck) {
        const winner = this._pos.side === 0 ? 'b' : 'w';
        return { ...base, over: true, result: winner === 'w' ? '1-0' : '0-1', reason: 'checkmate', winner };
      }
      return { ...base, over: true, result: '1/2-1/2', reason: 'stalemate' };
    }
    if (this.isInsufficientMaterial()) return { ...base, over: true, result: '1/2-1/2', reason: 'insufficient-material' };
    if (this._pos.halfmove >= 100) return { ...base, over: true, result: '1/2-1/2', reason: 'fifty-move' };
    if (this.repetitionCount() >= 3) return { ...base, over: true, result: '1/2-1/2', reason: 'threefold' };
    return base;
  }

  material() {
    const b = this._pos.board;
    const out = { w: 0, b: 0 };
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88 || !b[sq]) continue;
      out[COLOR[b[sq] >> 3]] += PIECE_VALUE_SIMPLE[b[sq] & 7];
    }
    return out;
  }

  pgn(headers = {}) {
    const st = this.status();
    const result = st.over ? st.result : '*';
    const tags = {
      Event: 'Becky Chess',
      Site: "Becky's Famous Franks",
      Date: '????.??.??',
      Round: '-',
      White: 'Team Mustard',
      Black: 'Team Ketchup',
      Result: result,
    };
    if (this._startFen !== START_FEN) {
      tags.SetUp = '1';
      tags.FEN = this._startFen;
    }
    if (st.over && st.reason !== 'checkmate') tags.Termination = st.reason;
    Object.assign(tags, headers);
    const esc = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const lines = Object.entries(tags).map(([k, v]) => `[${k} "${esc(v)}"]`);

    const tokens = [];
    const start = parseFen(this._startFen);
    let num = start.fullmove;
    let side = start.side;
    this._history.forEach((h, i) => {
      if (side === 0) tokens.push(`${num}.`);
      else if (i === 0) tokens.push(`${num}...`);
      tokens.push(h.info.san);
      if (side === 1) num++;
      side ^= 1;
    });
    tokens.push(tags.Result);
    const text = [];
    let line = '';
    for (const t of tokens) {
      if (line && line.length + 1 + t.length > 79) {
        text.push(line);
        line = t;
      } else {
        line = line ? `${line} ${t}` : t;
      }
    }
    if (line) text.push(line);
    return `${lines.join('\n')}\n\n${text.join('\n')}\n`;
  }

  ascii() {
    const b = this._pos.board;
    let s = '  +------------------------+\n';
    for (let r = 7; r >= 0; r--) {
      s += `${r + 1} |`;
      for (let f = 0; f < 8; f++) {
        const p = b[r * 16 + f];
        const ch = p ? (p & 8 ? TYPE_CHARS[p & 7] : TYPE_CHARS[p & 7].toUpperCase()) : '.';
        s += ` ${ch} `;
      }
      s += '|\n';
    }
    s += '  +------------------------+\n     a  b  c  d  e  f  g  h\n';
    return s;
  }
}
