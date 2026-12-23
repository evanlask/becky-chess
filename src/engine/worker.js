// Web Worker entry. Bundled by esbuild as a separate IIFE; imports only from
// src/engine. The message handler is exported so it can be tested in Node.

import { search } from './search.js';
import { ENGINE_VERSION } from './levels.js';

const clock = typeof performance !== 'undefined' && performance.now
  ? () => performance.now()
  : () => Date.now();

/**
 * Create a message handler.
 * @param {(msg: object) => void} post  sends a message to the main thread
 * @param {{ now?: () => number, searchFn?: Function, infoIntervalMs?: number }} [opts]
 * @returns {(data: any) => void}
 */
export function createWorkerHandler(post, opts = {}) {
  const now = opts.now || clock;
  const searchFn = opts.searchFn || search;
  const interval = opts.infoIntervalMs ?? 250; // at most 4 info messages per second
  return function handle(data) {
    if (!data || typeof data !== 'object') return;
    if (data.type === 'ping') {
      post({ type: 'ready', version: ENGINE_VERSION });
      return;
    }
    if (data.type !== 'search') {
      post({ type: 'error', id: data.id ?? null, message: `Unknown message type: ${data.type}` });
      return;
    }
    const id = data.id;
    let lastInfo = -Infinity;
    try {
      const res = searchFn({
        startFen: data.startFen,
        moves: Array.isArray(data.moves) ? data.moves : [],
        level: data.level,
        timeMs: data.timeMs,
        maxDepth: data.maxDepth,
        nodeLimit: data.nodeLimit,
        seed: data.seed,
        onInfo: (info) => {
          const t = now();
          if (t - lastInfo < interval) return;
          lastInfo = t;
          post({ type: 'info', id, depth: info.depth, score: info.score, mate: info.mate, pv: info.pv });
        },
      });
      post({
        type: 'bestmove', id,
        uci: res.uci, score: res.score, mate: res.mate, depth: res.depth,
        nodes: res.nodes, timeMs: res.timeMs, pv: res.pv,
      });
    } catch (err) {
      post({ type: 'error', id, message: String((err && err.message) || err) });
    }
  };
}

/** Wire the handler to a worker-like scope ({ postMessage, onmessage }). */
export function installWorker(scope, opts) {
  const handle = createWorkerHandler((msg) => scope.postMessage(msg), opts);
  scope.onmessage = (e) => handle(e.data);
  return handle;
}

/* global WorkerGlobalScope, self */
if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope) {
  installWorker(self);
}
