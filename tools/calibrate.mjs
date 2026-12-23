#!/usr/bin/env node
// AI calibration: self-play between adjacent levels (and level 1 vs a uniform
// random mover), games run in parallel on worker_threads with fixed seeds.
//
//   node tools/calibrate.mjs [--games=40] [--fast=1] [--threads=12] [--max-plies=400]
//                            [--only=5v4,1vR] [--seed=1]
//
// --fast scales the level 4/5 time budgets (600 ms / 1500 ms) by the given
// factor. Games reaching --max-plies are adjudicated as draws.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const SELF = fileURLToPath(import.meta.url);

if (isMainThread) {
  await main();
} else {
  await workerMain();
}

function parseArgs() {
  const args = { games: 40, fast: 1, threads: Math.min(12, os.cpus().length), maxPlies: 400, only: null, seed: 1 };
  for (const a of process.argv.slice(2)) {
    const [k, v] = a.replace(/^--/, '').split('=');
    if (k === 'games') args.games = Number(v);
    else if (k === 'fast') args.fast = Number(v);
    else if (k === 'threads') args.threads = Number(v);
    else if (k === 'max-plies') args.maxPlies = Number(v);
    else if (k === 'only') args.only = v.split(',');
    else if (k === 'seed') args.seed = Number(v);
  }
  return args;
}

async function main() {
  const args = parseArgs();
  const { LEVELS } = await import('../src/engine/levels.js');
  const PAIRINGS = [
    { key: '1vR', hi: 1, lo: 'random', target: 0.7 },
    { key: '2v1', hi: 2, lo: 1, target: 0.75 },
    { key: '3v2', hi: 3, lo: 2, target: 0.75 },
    { key: '4v3', hi: 4, lo: 3, target: 0.75 },
    { key: '5v4', hi: 5, lo: 4, target: 0.75 },
  ].filter((p) => !args.only || args.only.includes(p.key));

  const jobs = [];
  PAIRINGS.forEach((p, pi) => {
    for (let g = 0; g < args.games; g++) {
      jobs.push({
        pairing: p.key, hi: p.hi, lo: p.lo, hiWhite: g % 2 === 0,
        seed: (args.seed * 1000003 + pi * 10007 + g * 101) >>> 0,
        fast: args.fast, maxPlies: args.maxPlies,
      });
    }
  });
  // Longest pairings first so the pool drains evenly.
  const cost = (j) => (j.hi === 5 ? 4 : j.hi === 4 ? 2 : 1);
  jobs.sort((a, b) => cost(b) - cost(a));

  console.log(`Calibrating: ${jobs.length} games, ${args.threads} threads, fast=${args.fast}, max plies=${args.maxPlies}`);
  console.log(`Level 4 budget ${Math.round(LEVELS[4].timeMs * args.fast)} ms (max depth ${LEVELS[4].maxDepth}), ` +
    `level 5 budget ${Math.round(LEVELS[5].timeMs * args.fast)} ms`);
  const t0 = Date.now();
  const results = await runPool(jobs, args.threads, (done, total) => {
    if (done % 10 === 0 || done === total) {
      process.stdout.write(`  ${done}/${total} games (${((Date.now() - t0) / 1000).toFixed(0)} s)\n`);
    }
  });

  const rows = [];
  let allPass = true;
  for (const p of PAIRINGS) {
    const rs = results.filter((r) => r.pairing === p.key);
    const w = rs.filter((r) => r.winner === 'hi').length;
    const l = rs.filter((r) => r.winner === 'lo').length;
    const d = rs.length - w - l;
    const score = (w + d / 2) / rs.length;
    const pass = score >= p.target;
    allPass &&= pass;
    const reasons = {};
    for (const r of rs) reasons[r.reason] = (reasons[r.reason] || 0) + 1;
    rows.push({
      pairing: `L${p.hi} vs ${p.lo === 'random' ? 'random' : 'L' + p.lo}`,
      games: rs.length, W: w, D: d, L: l,
      score: `${(score * 100).toFixed(1)}%`, target: `${p.target * 100}%`, pass: pass ? 'PASS' : 'FAIL',
      avgPlies: Math.round(rs.reduce((a, r) => a + r.plies, 0) / rs.length),
      endings: Object.entries(reasons).map(([k, v]) => `${k}:${v}`).join(' '),
    });
  }
  console.log('\nW/D/L are from the higher level\'s point of view.');
  console.table(rows);
  console.log(`Total ${((Date.now() - t0) / 1000).toFixed(0)} s. ${allPass ? 'All targets met.' : 'SOME TARGETS FAILED.'}`);
  const p = (n) => LEVELS[n];
  console.log('Level parameters:');
  for (const n of [1, 2, 3]) {
    console.log(`  L${n}: depth ${p(n).depth}${p(n).quiescence ? ' + qsearch' : ''}, noise ±${p(n).noise} cp, ` +
      `random ${p(n).randomMove * 100}%, softmax T=${p(n).temperature}${p(n).topN ? `, top ${p(n).topN}` : ''}`);
  }
  console.log(`  L4: ID to depth ${p(4).maxDepth}, ${p(4).timeMs} ms, noise ±${p(4).noise} cp`);
  console.log(`  L5: ID, ${p(5).timeMs} ms, opening variety ${p(5).openingPlies} plies within ${p(5).openingMargin} cp`);
  process.exitCode = allPass ? 0 : 1;
}

function runPool(jobs, threads, onProgress) {
  return new Promise((resolve, reject) => {
    const results = [];
    let next = 0;
    let active = 0;
    const startOne = () => {
      if (next >= jobs.length) {
        if (active === 0) resolve(results);
        return;
      }
      const job = jobs[next++];
      active++;
      const w = new Worker(SELF, { workerData: job });
      w.once('message', (r) => {
        results.push({ ...job, ...r });
        onProgress(results.length, jobs.length);
      });
      w.once('error', reject);
      w.once('exit', () => {
        active--;
        startOne();
      });
    };
    for (let i = 0; i < Math.min(threads, jobs.length); i++) startOne();
  });
}

async function workerMain() {
  const { Game, search, START_FEN } = await import('../src/engine/index.js');
  const { LEVELS } = await import('../src/engine/levels.js');
  const { makeRng } = await import('../src/engine/zobrist.js');
  const job = workerData;
  const rng = makeRng(job.seed ^ 0x5bd1e995);
  const g = new Game();
  let plies = 0;
  while (!g.status().over && plies < job.maxPlies) {
    const whiteToMove = g.turn() === 'w';
    const player = whiteToMove === job.hiWhite ? job.hi : job.lo;
    let uci;
    if (player === 'random') {
      const moves = g.legalMoves();
      uci = moves[Math.floor(rng() * moves.length)].uci;
    } else {
      const req = {
        startFen: START_FEN,
        moves: g.uciHistory(),
        level: player,
        seed: (job.seed + plies * 7919) >>> 0,
      };
      if (player >= 4) req.timeMs = Math.max(20, Math.round(LEVELS[player].timeMs * job.fast));
      uci = search(req).uci;
    }
    if (!g.move(uci)) throw new Error(`engine returned illegal move ${uci} at ${g.fen()}`);
    plies++;
  }
  const st = g.status();
  let winner = null;
  if (st.over && st.winner) {
    const hiColor = job.hiWhite ? 'w' : 'b';
    winner = st.winner === hiColor ? 'hi' : 'lo';
  }
  parentPort.postMessage({ winner, reason: st.over ? st.reason : 'adjudicated', plies });
}
