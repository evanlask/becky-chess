// Standard Algebraic Notation for a legal move, given the full legal move list.

import { PAWN, KING, TYPE_CHARS, M_CAPTURE, M_CASTLE, sqName } from './constants.js';

export function moveSan(pos, m, legal, check, mate) {
  const from = m & 127;
  const to = (m >> 7) & 127;
  const promo = (m >> 14) & 7;
  const b = pos.board;
  const piece = b[from] & 7;
  const suffix = mate ? '#' : check ? '+' : '';
  if (m & M_CASTLE) return (to > from ? 'O-O' : 'O-O-O') + suffix;
  const capture = (m & M_CAPTURE) !== 0;
  let s = '';
  if (piece === PAWN) {
    if (capture) s += 'abcdefgh'[from & 7] + 'x';
    s += sqName(to);
    if (promo) s += '=' + TYPE_CHARS[promo].toUpperCase();
    return s + suffix;
  }
  s += TYPE_CHARS[piece].toUpperCase();
  if (piece !== KING) {
    let ambiguous = false;
    let sameFile = false;
    let sameRank = false;
    for (let i = 0; i < legal.length; i++) {
      const o = legal[i];
      const of = o & 127;
      if (of === from || ((o >> 7) & 127) !== to || (b[of] & 7) !== piece) continue;
      ambiguous = true;
      if ((of & 7) === (from & 7)) sameFile = true;
      if (of >> 4 === from >> 4) sameRank = true;
    }
    if (ambiguous) {
      if (!sameFile) s += 'abcdefgh'[from & 7];
      else if (!sameRank) s += (from >> 4) + 1;
      else s += sqName(from);
    }
  }
  if (capture) s += 'x';
  s += sqName(to);
  return s + suffix;
}
