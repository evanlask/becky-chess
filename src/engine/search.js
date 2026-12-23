// Alpha-beta search: iterative deepening PVS with aspiration windows,
// quiescence, a typed-array transposition table, killers/history, null-move
// pruning, LMR and check extensions. Pure and synchronous: the same request
// and seed give the same answer (time limits aside; use nodeLimit for tests).

import {
  PAWN, QUEEN, START_FEN, M_CAPTURE, M_EP, M_PROMO, moveToUci,
} from './constants.js';
import { parseFen } from './fen.js';
import { generateMoves, hasLegalMove } from './movegen.js';
import { evaluate } from './eval.js';
import { levelConfig } from './levels.js';
import { makeRng, mulberry32 } from './zobrist.js';

export const MATE = 30000;
export const MATE_BOUND = 29000;
const INF = 32000;
const MAX_PLY = 96;
const MAX_MOVES = 320;
const TT_BITS = 21;
const TT_SIZE = 1 << TT_BITS;
const TT_MASK = TT_SIZE - 1;
const TT_EXACT = 1;
const TT_LOWER = 2;
const TT_UPPER = 3;

const VICTIM = [0, 100, 300, 320, 500, 900, 0];

const now = typeof performance !== 'undefined' && performance.now
  ? () => performance.now()
  : () => Date.now();

// ---- preallocated search state ----
let ttKey = null;
let ttData = null;
let ttScore = null;
let searchCounter = 0;
let salt = 0;

const moveBuf = new Int32Array(MAX_PLY * MAX_MOVES);
const scoreBuf = new Int32Array(MAX_PLY * MAX_MOVES);
const pvTable = new Int32Array(MAX_PLY * MAX_PLY);
const pvLen = new Int32Array(MAX_PLY + 1);
const killers = new Int32Array(MAX_PLY * 2);
const historyTab = new Int32Array(16 * 128);
const LMR = new Int8Array(64 * 64);
for (let d = 1; d < 64; d++) {
  for (let i = 1; i < 64; i++) LMR[d * 64 + i] = Math.floor(0.8 + (Math.log(d) * Math.log(i)) / 2.4);
}

let pos = null;
let nodes = 0;
let stopped = false;
let nextCheck = 0;
let nodeLimit = 0;
let deadline = 0;
let useQ = true;
let extend = true;
let rootBestIdx = -1;
let rootBestRaw = 0;

function ensureTT() {
  if (!ttKey) {
    ttKey = new Int32Array(TT_SIZE);
    ttData = new Int32Array(TT_SIZE);
    ttScore = new Int16Array(TT_SIZE);
  }
}

function checkLimits() {
  if (nodeLimit > 0 && nodes >= nodeLimit) {
    stopped = true;
    return;
  }
  if (deadline > 0 && now() >= deadline) {
    stopped = true;
    return;
  }
  nextCheck = nodes + 2048;
  if (nodeLimit > 0 && nextCheck > nodeLimit) nextCheck = nodeLimit;
}

function scoreMoves(start, end, ttMove, ply) {
  const b = pos.board;
  const k1 = killers[ply * 2];
  const k2 = killers[ply * 2 + 1];
  for (let i = start; i < end; i++) {
    const m = moveBuf[i];
    let s;
    if (m === ttMove) s = 4000000;
    else if (m & M_CAPTURE) {
      const victim = m & M_EP ? PAWN : b[(m >> 7) & 127] & 7;
      s = 2000000 + VICTIM[victim] * 8 - (b[m & 127] & 7);
      if (m & M_PROMO && ((m >> 14) & 7) === QUEEN) s += 10000;
    } else if (m & M_PROMO) {
      s = ((m >> 14) & 7) === QUEEN ? 1950000 : -1000000;
    } else if (m === k1) s = 1800000;
    else if (m === k2) s = 1700000;
    else s = historyTab[b[m & 127] * 128 + ((m >> 7) & 127)];
    scoreBuf[i] = s;
  }
}

function pickNext(i, end) {
  let bi = i;
  let bs = scoreBuf[i];
  for (let j = i + 1; j < end; j++) {
    if (scoreBuf[j] > bs) {
      bs = scoreBuf[j];
      bi = j;
    }
  }
  if (bi !== i) {
    const m = moveBuf[i];
    moveBuf[i] = moveBuf[bi];
    moveBuf[bi] = m;
    const s = scoreBuf[i];
    scoreBuf[i] = scoreBuf[bi];
    scoreBuf[bi] = s;
  }
  return moveBuf[i];
}

function updatePv(ply, m) {
  const row = ply * MAX_PLY;
  const next = (ply + 1) * MAX_PLY;
  pvTable[row + ply] = m;
  const len = pvLen[ply + 1];
  for (let j = ply + 1; j < len; j++) pvTable[row + j] = pvTable[next + j];
  pvLen[ply] = len > ply + 1 ? len : ply + 1;
}

function qsearch(alpha, beta, ply) {
  pvLen[ply] = ply;
  if (++nodes >= nextCheck) checkLimits();
  if (stopped) return 0;
  const stand = evaluate(pos);
  if (ply >= MAX_PLY - 1) return stand;
  if (stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  const start = ply * MAX_MOVES;
  const end = generateMoves(pos, moveBuf, start, true);
  scoreMoves(start, end, 0, ply);
  const b = pos.board;
  let best = stand;
  for (let i = start; i < end; i++) {
    const m = pickNext(i, end);
    if (!(m & M_PROMO)) {
      const victim = m & M_EP ? PAWN : b[(m >> 7) & 127] & 7;
      if (stand + VICTIM[victim] + 200 <= alpha) continue; // delta pruning
    }
    pos.make(m);
    if (pos.leftInCheck()) {
      pos.unmake();
      continue;
    }
    const s = -qsearch(-beta, -alpha, ply + 1);
    pos.unmake();
    if (stopped) return 0;
    if (s > best) {
      best = s;
      if (s > alpha) {
        alpha = s;
        if (s >= beta) break;
      }
    }
  }
  return best;
}

function negamax(depth, alpha, beta, ply, inCheck, nullOk) {
  pvLen[ply] = ply;
  if (++nodes >= nextCheck) checkLimits();
  if (stopped) return 0;

  if (ply > 0) {
    if (pos.isRepetition() || pos.isMaterialDraw()) return 0;
    if (pos.halfmove >= 100) {
      if (!inCheck || hasLegalMove(pos, moveBuf, ply * MAX_MOVES)) return 0;
      return -MATE + ply;
    }
    // mate distance pruning
    const ma = -MATE + ply;
    if (alpha < ma) alpha = ma;
    const mb = MATE - ply - 1;
    if (beta > mb) beta = mb;
    if (alpha >= beta) return alpha;
  }

  if (inCheck && extend) depth++;
  if (depth <= 0) return useQ ? qsearch(alpha, beta, ply) : evaluate(pos);
  if (ply >= MAX_PLY - 1) return evaluate(pos);

  const pvNode = beta - alpha > 1;
  const idx = pos.hlo & TT_MASK;
  const key = pos.hhi ^ salt;
  let ttMove = 0;
  if (ttKey[idx] === key) {
    const d = ttData[idx];
    ttMove = d & 0x3fffff;
    const flag = (d >>> 22) & 3;
    if (!pvNode && d >>> 24 >= depth && flag) {
      let s = ttScore[idx];
      if (s > MATE_BOUND) s -= ply;
      else if (s < -MATE_BOUND) s += ply;
      if (flag === TT_EXACT || (flag === TT_LOWER && s >= beta) || (flag === TT_UPPER && s <= alpha)) return s;
    }
  }

  // Null-move pruning: not in PV, not in check, not with only king and pawns,
  // never twice in a row.
  if (!pvNode && !inCheck && nullOk && depth >= 3 && pos.hasNonPawnMaterial(pos.side) && beta < MATE_BOUND) {
    if (evaluate(pos) >= beta) {
      const R = depth >= 7 ? 3 : 2;
      pos.makeNull();
      const s = -negamax(depth - 1 - R, -beta, -beta + 1, ply + 1, false, false);
      pos.unmakeNull();
      if (stopped) return 0;
      if (s >= beta) return s >= MATE_BOUND ? beta : s;
    }
  }

  const start = ply * MAX_MOVES;
  const end = generateMoves(pos, moveBuf, start, false);
  scoreMoves(start, end, ttMove, ply);
  const alphaOrig = alpha;
  const k1 = killers[ply * 2];
  const k2 = killers[ply * 2 + 1];
  let legal = 0;
  let best = -INF;
  let bestMove = 0;
  for (let i = start; i < end; i++) {
    const m = pickNext(i, end);
    pos.make(m);
    if (pos.leftInCheck()) {
      pos.unmake();
      continue;
    }
    legal++;
    const givesCheck = pos.inCheck();
    const quiet = (m & (M_CAPTURE | M_PROMO)) === 0;
    let s;
    if (legal === 1) {
      s = -negamax(depth - 1, -beta, -alpha, ply + 1, givesCheck, true);
    } else {
      let r = 0;
      if (depth >= 3 && legal > 3 && quiet && !inCheck && !givesCheck && m !== k1 && m !== k2) {
        r = LMR[(depth < 63 ? depth : 63) * 64 + (legal < 63 ? legal : 63)];
        if (pvNode) r--;
        if (r > depth - 2) r = depth - 2;
        if (r < 0) r = 0;
      }
      s = -negamax(depth - 1 - r, -alpha - 1, -alpha, ply + 1, givesCheck, true);
      if (s > alpha && r > 0 && !stopped) s = -negamax(depth - 1, -alpha - 1, -alpha, ply + 1, givesCheck, true);
      if (s > alpha && s < beta && !stopped) s = -negamax(depth - 1, -beta, -alpha, ply + 1, givesCheck, true);
    }
    pos.unmake();
    if (stopped) return 0;
    if (s > best) {
      best = s;
      bestMove = m;
      if (s > alpha) {
        alpha = s;
        updatePv(ply, m);
        if (s >= beta) {
          if (quiet) {
            if (m !== k1) {
              killers[ply * 2 + 1] = k1;
              killers[ply * 2] = m;
            }
            const hi = pos.board[m & 127] * 128 + ((m >> 7) & 127);
            historyTab[hi] += depth * depth;
            if (historyTab[hi] > 1000000) for (let j = 0; j < historyTab.length; j++) historyTab[j] >>= 1;
          }
          break;
        }
      }
    }
  }
  if (legal === 0) return inCheck ? -MATE + ply : 0;

  const flag = best >= beta ? TT_LOWER : best > alphaOrig ? TT_EXACT : TT_UPPER;
  let ts = best;
  if (ts > MATE_BOUND) ts += ply;
  else if (ts < -MATE_BOUND) ts -= ply;
  ttKey[idx] = key;
  ttData[idx] = (flag === TT_UPPER ? ttMove : bestMove) | (flag << 22) | (depth << 24);
  ttScore[idx] = ts;
  return best;
}

/** Root search over a legal move list, with per-move root offsets (noise). */
function rootSearch(depth, alpha, beta, rootMoves, offs) {
  pvLen[0] = 0;
  let best = -INF;
  rootBestIdx = -1;
  for (let i = 0; i < rootMoves.length; i++) {
    const m = rootMoves[i];
    const off = offs[i];
    const a = alpha - off;
    const b = beta - off;
    pos.make(m);
    const gc = pos.inCheck();
    let s;
    if (i === 0) {
      s = -negamax(depth - 1, -b, -a, 1, gc, true);
    } else {
      s = -negamax(depth - 1, -a - 1, -a, 1, gc, true);
      if (!stopped && s > a && s < b) s = -negamax(depth - 1, -b, -a, 1, gc, true);
    }
    pos.unmake();
    if (stopped) break;
    const total = s + off;
    if (total > best) {
      best = total;
      rootBestIdx = i;
      rootBestRaw = s;
      if (total > alpha) {
        alpha = total;
        updatePv(0, m);
        if (alpha >= beta) break;
      }
    }
  }
  return best;
}

export function mateOf(score) {
  if (score >= MATE_BOUND) return Math.ceil((MATE - score) / 2);
  if (score <= -MATE_BOUND) return -Math.ceil((MATE + score) / 2);
  return null;
}

/** Replay UCI moves from a FEN; throws on any illegal move. */
export function buildPosition(startFen, moves) {
  const p = parseFen(startFen);
  const buf = new Int32Array(MAX_MOVES);
  for (const raw of moves) {
    const uci = String(raw).toLowerCase();
    const n = generateMoves(p, buf, 0, false);
    let found = 0;
    for (let i = 0; i < n; i++) {
      if (moveToUci(buf[i]) === uci) {
        found = buf[i];
        break;
      }
    }
    if (!found) throw new Error(`Illegal move in history: ${raw}`);
    p.make(found);
    if (p.leftInCheck()) {
      p.unmake();
      throw new Error(`Illegal move in history: ${raw}`);
    }
  }
  return p;
}

function orderedRootMoves() {
  const end = generateMoves(pos, moveBuf, 0, false);
  scoreMoves(0, end, 0, 0);
  const out = [];
  for (let i = 0; i < end; i++) {
    const m = pickNext(i, end);
    pos.make(m);
    if (!pos.leftInCheck()) out.push(m);
    pos.unmake();
  }
  return out;
}

function pvFromTable() {
  const out = [];
  for (let j = 0; j < pvLen[0]; j++) out.push(moveToUci(pvTable[j]));
  return out;
}

/**
 * search(request) -> { uci, score, mate, depth, nodes, timeMs, pv }
 * See docs/engine-notes.md.
 */
export function search(req = {}) {
  const t0 = now();
  const cfg = levelConfig(req.level ?? 5);
  pos = buildPosition(req.startFen || START_FEN, req.moves || []);
  const seed = req.seed != null ? req.seed >>> 0 : (Date.now() ^ Math.floor(Math.random() * 4294967296)) >>> 0;
  const rng = makeRng(seed);
  ensureTT();
  searchCounter++;
  salt = mulberry32(searchCounter * 0x9e3779b1)() | 0;
  killers.fill(0);
  historyTab.fill(0);
  nodes = 0;
  stopped = false;

  const inCheck = pos.inCheck();
  const rootMoves = orderedRootMoves();
  const finish = (r) => ({ ...r, score: r.score | 0, nodes, timeMs: Math.round(now() - t0) });
  if (rootMoves.length === 0) {
    return finish({ uci: null, score: inCheck ? -MATE : 0, mate: inCheck ? 0 : null, depth: 0, pv: [] });
  }
  if (rootMoves.length === 1) {
    const uci = moveToUci(rootMoves[0]);
    return finish({ uci, score: evaluate(pos), mate: null, depth: 0, pv: [uci] });
  }

  nodeLimit = req.nodeLimit > 0 ? Math.floor(req.nodeLimit) : 0;
  const timeMs = typeof req.timeMs === 'number' ? req.timeMs : nodeLimit ? 0 : cfg.timeMs;
  deadline = timeMs > 0 ? t0 + timeMs : 0;
  nextCheck = nodeLimit > 0 ? Math.min(2048, nodeLimit) : 2048;
  const capDepth = typeof req.maxDepth === 'number' && req.maxDepth >= 1 ? Math.floor(req.maxDepth) : Infinity;

  if (cfg.mode === 'fixed') return finish(fixedSearch(cfg, rootMoves, rng, capDepth, req.onInfo));
  return finish(idSearch(cfg, rootMoves, rng, capDepth, t0, timeMs, req.onInfo));
}

function fixedSearch(cfg, rootMoves, rng, capDepth, onInfo) {
  useQ = cfg.quiescence;
  extend = cfg.quiescence;
  const depth = Math.max(1, Math.min(cfg.depth, capDepth));
  const scored = [];
  for (const m of rootMoves) {
    pos.make(m);
    let s;
    const gc = pos.inCheck();
    if (!hasLegalMove(pos, moveBuf, MAX_MOVES)) s = gc ? MATE - 1 : 0;
    else s = -negamax(depth - 1, -INF, INF, 1, gc, true);
    pos.unmake();
    if (stopped) break;
    scored.push({ m, s });
  }
  if (scored.length === 0) scored.push({ m: rootMoves[0], s: 0 });
  scored.sort((x, y) => y.s - x.s);
  const bestRaw = scored[0].s;

  let chosen;
  if (rng() < cfg.randomMove) {
    const m = rootMoves[Math.floor(rng() * rootMoves.length)];
    chosen = scored.find((x) => x.m === m) || { m, s: bestRaw };
  } else {
    const noisy = scored.map((x) => ({ m: x.m, s: x.s, v: x.s + (cfg.noise ? (rng() * 2 - 1) * cfg.noise : 0) }));
    noisy.sort((x, y) => y.v - x.v);
    const top = cfg.topN > 0 ? noisy.slice(0, cfg.topN) : noisy;
    const T = cfg.temperature;
    const w = top.map((x) => Math.exp((x.v - top[0].v) / T));
    const total = w.reduce((a, c) => a + c, 0);
    let r = rng() * total;
    chosen = top[top.length - 1];
    for (let i = 0; i < top.length; i++) {
      r -= w[i];
      if (r < 0) {
        chosen = top[i];
        break;
      }
    }
  }
  const uci = moveToUci(chosen.m);
  const out = { uci, score: chosen.s, mate: mateOf(chosen.s), depth, pv: [uci] };
  if (onInfo) onInfo({ depth, score: out.score, mate: out.mate, pv: out.pv, nodes });
  return out;
}

function idSearch(cfg, rootMoves, rng, capDepth, t0, timeMs, onInfo) {
  useQ = true;
  extend = true;
  const n = rootMoves.length;
  const offs = new Int32Array(n);
  if (cfg.noise) for (let i = 0; i < n; i++) offs[i] = Math.round((rng() * 2 - 1) * cfg.noise);
  const maxDepth = Math.max(1, Math.min(cfg.maxDepth, capDepth, MAX_PLY - 16));
  const softTime = timeMs > 0 ? t0 + timeMs * 0.5 : 0;
  const softNodes = nodeLimit > 0 ? nodeLimit * 0.5 : 0;

  let best = null;
  let prev = 0;
  for (let d = 1; d <= maxDepth; d++) {
    if (d > 1 && ((softTime && now() >= softTime) || (softNodes && nodes >= softNodes))) break;
    let alpha = -INF;
    let beta = INF;
    if (d >= 4 && Math.abs(prev) < MATE_BOUND) {
      alpha = prev - 30;
      beta = prev + 30;
    }
    let s;
    for (;;) {
      s = rootSearch(d, alpha, beta, rootMoves, offs);
      if (stopped) break;
      if (s <= alpha && alpha > -INF) alpha = -INF;
      else if (s >= beta && beta < INF) beta = INF;
      else break;
    }
    if (stopped) {
      // Use a partial iteration only if nothing has completed yet.
      if (!best && rootBestIdx >= 0) {
        const m = rootMoves[rootBestIdx];
        best = { m, raw: rootBestRaw, depth: d, pv: [moveToUci(m)] };
      }
      break;
    }
    const bi = rootBestIdx;
    const m = rootMoves[bi];
    const off = offs[bi];
    for (let j = bi; j > 0; j--) {
      rootMoves[j] = rootMoves[j - 1];
      offs[j] = offs[j - 1];
    }
    rootMoves[0] = m;
    offs[0] = off;
    best = { m, raw: rootBestRaw, depth: d, pv: pvFromTable() };
    if (best.pv[0] !== moveToUci(m)) best.pv = [moveToUci(m)];
    prev = s;
    if (onInfo) onInfo({ depth: d, score: best.raw, mate: mateOf(best.raw), pv: best.pv.slice(), nodes });
    if (Math.abs(best.raw) >= MATE_BOUND && MATE - Math.abs(best.raw) <= d) break;
  }
  if (!best) best = { m: rootMoves[0], raw: 0, depth: 0, pv: [moveToUci(rootMoves[0])] };

  let chosen = best.m;
  // Level 5 opening variety: a random pick among moves within `openingMargin`.
  const gamePly = (pos.fullmove - 1) * 2 + pos.side;
  if (cfg.openingPlies && gamePly < cfg.openingPlies && best.depth >= 1 &&
      Math.abs(best.raw) < MATE_BOUND && rootMoves[0] === best.m) {
    const threshold = best.raw - cfg.openingMargin;
    const cands = [best.m];
    for (let i = 1; i < n; i++) {
      const m = rootMoves[i];
      pos.make(m);
      const s = -negamax(best.depth - 1, -threshold, -threshold + 1, 1, pos.inCheck(), true);
      pos.unmake();
      if (stopped) break;
      if (s >= threshold) cands.push(m);
    }
    chosen = cands[Math.floor(rng() * cands.length)];
  }
  const uci = moveToUci(chosen);
  return {
    uci,
    score: best.raw,
    mate: mateOf(best.raw),
    depth: best.depth,
    pv: chosen === best.m ? best.pv : [uci],
  };
}
