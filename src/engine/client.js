// Browser-side engine client: runs search() in a Web Worker (Blob URL, then
// data: URL), or on the main thread as a fallback. See docs/engine-notes.md.
//
// Optional injection points (for tests / unusual hosts):
//   WorkerImpl, BlobImpl, createObjectURL, revokeObjectURL, requestFrame,
//   searchImpl, readyTimeoutMs, watchdogExtraMs, fallbackCapMs.

import { search as engineSearch } from './search.js';
import { budgetFor } from './levels.js';

function cancelledError() {
  const e = new Error('Search cancelled');
  e.cancelled = true;
  return e;
}

const MAX_RESPAWN_FAILURES = 3;

export class EngineClient {
  constructor({
    getWorkerSource,
    forceFallback = false,
    WorkerImpl = globalThis.Worker,
    BlobImpl = globalThis.Blob,
    createObjectURL = globalThis.URL && globalThis.URL.createObjectURL
      ? (b) => globalThis.URL.createObjectURL(b) : null,
    revokeObjectURL = globalThis.URL && globalThis.URL.revokeObjectURL
      ? (u) => globalThis.URL.revokeObjectURL(u) : null,
    requestFrame = typeof globalThis.requestAnimationFrame === 'function'
      ? (cb) => globalThis.requestAnimationFrame(cb) : null,
    searchImpl = engineSearch,
    readyTimeoutMs = 1500,
    watchdogExtraMs = 4000,
    fallbackCapMs = 400,
  } = {}) {
    this._getSrc = getWorkerSource;
    this._forceFallback = forceFallback;
    this._Worker = WorkerImpl;
    this._Blob = BlobImpl;
    this._createURL = createObjectURL;
    this._revokeURL = revokeObjectURL;
    this._raf = requestFrame;
    this._searchImpl = searchImpl;
    this._readyTimeout = readyTimeoutMs;
    this._watchdogExtra = watchdogExtraMs;
    this._fallbackCap = fallbackCapMs;
    this._mode = 'starting';
    this._initPromise = null;
    this._worker = null;
    this._kind = null; // 'blob' | 'data'
    this._src = null;
    this._blobUrl = null;
    this._job = null;
    this._seq = 0;
    this._failures = 0;
    this._disposed = false;
  }

  get mode() {
    return this._mode;
  }

  /** @returns {Promise<'worker'|'fallback'>} */
  init() {
    if (!this._initPromise) this._initPromise = this._doInit();
    return this._initPromise;
  }

  async _doInit() {
    if (!this._forceFallback && typeof this._Worker === 'function' && typeof this._getSrc === 'function') {
      let src = null;
      try {
        src = this._getSrc();
      } catch {
        src = null;
      }
      if (typeof src === 'string' && src.length) {
        this._src = src;
        for (const kind of ['blob', 'data']) {
          if (kind === 'blob' && !(this._Blob && this._createURL)) continue;
          const w = await this._tryWorker(kind);
          if (this._disposed) {
            if (w) safeTerminate(w);
            break;
          }
          if (w) {
            this._kind = kind;
            this._attach(w);
            this._mode = 'worker';
            return 'worker';
          }
          if (kind === 'blob') this._dropBlobUrl();
        }
      }
    }
    this._mode = 'fallback';
    return 'fallback';
  }

  _makeWorker(kind) {
    if (kind === 'blob') {
      if (!this._blobUrl) this._blobUrl = this._createURL(new this._Blob([this._src], { type: 'text/javascript' }));
      return new this._Worker(this._blobUrl);
    }
    return new this._Worker('data:text/javascript;charset=utf-8,' + encodeURIComponent(this._src));
  }

  _dropBlobUrl() {
    if (this._blobUrl && this._revokeURL) {
      try {
        this._revokeURL(this._blobUrl);
      } catch {
        /* ignore */
      }
    }
    this._blobUrl = null;
  }

  // Construct a worker and wait for it to answer ping with ready.
  _tryWorker(kind) {
    return new Promise((resolve) => {
      let w = null;
      let done = false;
      let timer = null;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (w) {
          w.onmessage = null;
          w.onerror = null;
          if (!ok) safeTerminate(w);
        }
        resolve(ok ? w : null);
      };
      try {
        w = this._makeWorker(kind);
      } catch {
        resolve(null);
        return;
      }
      timer = setTimeout(() => finish(false), this._readyTimeout);
      w.onmessage = (e) => {
        if (e && e.data && e.data.type === 'ready') finish(true);
      };
      w.onerror = (e) => {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        finish(false);
      };
      try {
        w.postMessage({ type: 'ping' });
      } catch {
        finish(false);
      }
    });
  }

  _attach(w) {
    this._worker = w;
    w.onmessage = (e) => this._onMessage(w, e ? e.data : null);
    w.onerror = (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      this._onWorkerError(w);
    };
  }

  _respawn() {
    const old = this._worker;
    this._worker = null;
    if (old) {
      old.onmessage = null;
      old.onerror = null;
      safeTerminate(old);
    }
    if (this._disposed || this._mode !== 'worker') return;
    if (this._failures >= MAX_RESPAWN_FAILURES) {
      this._mode = 'fallback';
      return;
    }
    try {
      const w = this._makeWorker(this._kind);
      this._attach(w);
      w.postMessage({ type: 'ping' });
    } catch {
      this._worker = null;
      this._mode = 'fallback';
    }
  }

  /**
   * Start a search. Only one search is in flight at a time: starting a new one
   * cancels the previous one.
   */
  search(request) {
    if (this._disposed) return Promise.reject(new Error('EngineClient disposed'));
    if (this._job) this.cancel();
    const job = { id: ++this._seq, request: request || {}, resolve: null, reject: null, timer: null, done: false };
    const promise = new Promise((res, rej) => {
      job.resolve = res;
      job.reject = rej;
    });
    this._job = job;
    this._start(job);
    return promise;
  }

  async _start(job) {
    if (this._mode === 'starting') {
      await this.init();
      if (job.done || this._job !== job) return;
    }
    if (this._mode === 'worker' && this._worker) this._startWorker(job);
    else this._runFallback(job);
  }

  _startWorker(job) {
    const r = job.request;
    let budget;
    try {
      budget = budgetFor(r);
    } catch (e) {
      this._fail(job, e);
      return;
    }
    job.timer = setTimeout(() => this._onWatchdog(job), budget + this._watchdogExtra);
    try {
      this._worker.postMessage({
        type: 'search',
        id: job.id,
        startFen: r.startFen,
        moves: Array.isArray(r.moves) ? r.moves.slice() : [],
        level: r.level,
        timeMs: r.timeMs,
        maxDepth: r.maxDepth,
        seed: r.seed,
        nodeLimit: r.nodeLimit,
      });
    } catch {
      this._failures++;
      this._respawn();
      this._emergency(job);
    }
  }

  _onMessage(worker, msg) {
    if (worker !== this._worker || !msg) return; // message from a terminated worker
    if (msg.type === 'ready') {
      this._failures = 0;
      return;
    }
    const job = this._job;
    if (!job || msg.id !== job.id) return; // stale id
    if (msg.type === 'info') {
      if (typeof job.request.onInfo === 'function') {
        try {
          job.request.onInfo({ depth: msg.depth, score: msg.score, mate: msg.mate, pv: msg.pv, nodes: msg.nodes });
        } catch {
          /* UI callback errors must not kill the search */
        }
      }
    } else if (msg.type === 'bestmove') {
      this._failures = 0;
      this._resolve(job, {
        uci: msg.uci, score: msg.score, mate: msg.mate, depth: msg.depth,
        nodes: msg.nodes, timeMs: msg.timeMs, pv: msg.pv || [],
      });
    } else if (msg.type === 'error') {
      this._fail(job, new Error(msg.message || 'Engine error'));
    }
  }

  _onWorkerError(worker) {
    if (worker !== this._worker) return;
    this._failures++;
    const job = this._job;
    this._respawn();
    if (job && !job.done) this._emergency(job);
  }

  _onWatchdog(job) {
    if (job.done || this._job !== job) return;
    this._failures++;
    this._respawn();
    this._emergency(job);
  }

  // Watchdog / crash recovery: a quick depth-2 search on the main thread.
  _emergency(job) {
    if (job.done) return;
    try {
      const res = this._searchImpl({ ...job.request, onInfo: undefined, maxDepth: 2, timeMs: this._fallbackCap });
      this._resolve(job, res);
    } catch (e) {
      this._fail(job, e);
    }
  }

  async _runFallback(job) {
    await this._yieldFrame();
    if (job.done || this._job !== job) return;
    try {
      const cap = Math.min(budgetFor(job.request), this._fallbackCap);
      const res = this._searchImpl({ ...job.request, timeMs: cap });
      this._resolve(job, res);
    } catch (e) {
      this._fail(job, e);
    }
  }

  // One animation frame plus a macrotask, so the UI can paint "thinking".
  // A timeout guards against rAF never firing (hidden tab).
  _yieldFrame() {
    return new Promise((resolve) => {
      let fired = false;
      const go = () => {
        if (fired) return;
        fired = true;
        setTimeout(resolve, 0);
      };
      if (this._raf) {
        this._raf(go);
        setTimeout(go, 100);
      } else {
        go();
      }
    });
  }

  _settle(job) {
    job.done = true;
    clearTimeout(job.timer);
    if (this._job === job) this._job = null;
  }

  _resolve(job, value) {
    if (job.done) return;
    this._settle(job);
    job.resolve(value);
  }

  _fail(job, err) {
    if (job.done) return;
    this._settle(job);
    job.reject(err);
  }

  /** Cancel the in-flight search (if any); its promise rejects with .cancelled. */
  cancel() {
    const job = this._job;
    if (!job) return;
    this._settle(job);
    if (this._mode === 'worker' && this._worker) this._respawn();
    job.reject(cancelledError());
  }

  dispose() {
    this.cancel();
    this._disposed = true;
    if (this._worker) {
      this._worker.onmessage = null;
      this._worker.onerror = null;
      safeTerminate(this._worker);
      this._worker = null;
    }
    this._dropBlobUrl();
  }
}

function safeTerminate(w) {
  try {
    w.terminate();
  } catch {
    /* ignore */
  }
}
