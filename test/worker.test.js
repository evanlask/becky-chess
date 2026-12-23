import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerHandler, installWorker } from '../src/engine/worker.js';
import { EngineClient } from '../src/engine/client.js';
import { ENGINE_VERSION } from '../src/engine/levels.js';
import { Game, START_FEN } from '../src/engine/index.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const isLegal = (uci, fen = START_FEN, moves = []) => {
  const g = new Game(fen);
  for (const m of moves) g.move(m);
  return g.legalMoves().some((m) => m.uci === uci);
};

describe('worker message handler', () => {
  test('ping -> ready', () => {
    const out = [];
    createWorkerHandler((m) => out.push(m))({ type: 'ping' });
    assert.deepEqual(out, [{ type: 'ready', version: ENGINE_VERSION }]);
  });

  test('search -> info (throttled) then bestmove', () => {
    const out = [];
    let t = 0;
    const now = () => (t += 100); // every call advances the fake clock by 100 ms
    const h = createWorkerHandler((m) => out.push(m), { now });
    h({ type: 'search', id: 7, startFen: START_FEN, moves: ['e2e4'], level: 'hint', maxDepth: 8, seed: 1 });
    const infos = out.filter((m) => m.type === 'info');
    const best = out.at(-1);
    assert.equal(best.type, 'bestmove');
    assert.equal(best.id, 7);
    assert.ok(isLegal(best.uci, START_FEN, ['e2e4']));
    for (const k of ['score', 'mate', 'depth', 'nodes', 'timeMs']) assert.ok(k in best, k);
    assert.equal(best.depth, 8);
    // 8 iterations reported at 100 ms spacing, but at most one per 250 ms
    assert.ok(infos.length >= 2 && infos.length <= 3, `got ${infos.length} infos`);
    for (const i of infos) {
      assert.equal(i.id, 7);
      assert.deepEqual(Object.keys(i).sort(), ['depth', 'id', 'mate', 'pv', 'score', 'type']);
    }
    assert.equal(out.indexOf(best), out.length - 1);
  });

  test('errors are reported with the id', () => {
    const out = [];
    const h = createWorkerHandler((m) => out.push(m));
    h({ type: 'search', id: 3, startFen: START_FEN, moves: ['e2e5'], level: 2 });
    h({ type: 'search', id: 4, startFen: 'not a fen', moves: [], level: 2 });
    h({ type: 'bogus', id: 5 });
    h(null);
    assert.deepEqual(out.map((m) => [m.type, m.id]), [['error', 3], ['error', 4], ['error', 5]]);
    assert.match(out[0].message, /Illegal/);
  });

  test('installWorker wires onmessage/postMessage of a fake self', () => {
    const posted = [];
    const fakeSelf = { postMessage: (m) => posted.push(m), onmessage: null };
    installWorker(fakeSelf);
    fakeSelf.onmessage({ data: { type: 'ping' } });
    fakeSelf.onmessage({ data: { type: 'search', id: 1, startFen: START_FEN, moves: [], level: 1, seed: 5 } });
    assert.equal(posted[0].type, 'ready');
    assert.equal(posted.at(-1).type, 'bestmove');
    assert.ok(isLegal(posted.at(-1).uci));
  });
});

/**
 * Fake Worker factory. `plan` controls behaviour per URL kind:
 *   ok | throw (constructor throws) | silent (never answers) | asyncError (fires onerror)
 * and `search`: normal | silent | hold (queue until release()) | crash (onerror on search)
 */
function makeFakeWorker(plan = {}) {
  const instances = [];
  class FakeWorker {
    constructor(url) {
      this.url = url;
      this.kind = url.startsWith('data:') ? 'data' : 'blob';
      const behaviour = plan[this.kind] || 'ok';
      if (behaviour === 'throw') throw new Error('SecurityError (fake)');
      this.behaviour = behaviour;
      this.terminated = false;
      this.onmessage = null;
      this.onerror = null;
      this.sent = [];
      this.held = [];
      this.handler = createWorkerHandler((m) => this.emit(m));
      instances.push(this);
      if (behaviour === 'asyncError') setTimeout(() => this.onerror && this.onerror({ message: 'boom' }), 5);
    }
    postMessage(msg) {
      this.sent.push(msg);
      if (this.behaviour !== 'ok') return;
      const mode = msg.type === 'search' ? plan.search || 'normal' : 'normal';
      if (mode === 'silent') return;
      if (mode === 'hold') {
        this.held.push(msg);
        return;
      }
      if (mode === 'crash') {
        setTimeout(() => !this.terminated && this.onerror && this.onerror({ message: 'crash' }), 1);
        return;
      }
      setTimeout(() => !this.terminated && this.handler(structuredClone(msg)), 0);
    }
    release() {
      const h = this.held;
      this.held = [];
      for (const m of h) this.handler(structuredClone(m));
    }
    emit(msg) {
      if (this.terminated) return;
      const m = structuredClone(msg);
      setTimeout(() => !this.terminated && this.onmessage && this.onmessage({ data: m }), 0);
    }
    inject(msg) {
      if (this.onmessage) this.onmessage({ data: msg });
    }
    terminate() {
      this.terminated = true;
    }
  }
  return { FakeWorker, instances };
}

const raf = (cb) => setTimeout(cb, 0);
const baseOpts = (FakeWorker, extra = {}) => ({
  getWorkerSource: () => 'self.onmessage = () => {}',
  WorkerImpl: FakeWorker,
  requestFrame: raf,
  readyTimeoutMs: 60,
  ...extra,
});

describe('EngineClient', () => {
  test('init via blob worker; search resolves with info callbacks', async () => {
    const { FakeWorker, instances } = makeFakeWorker();
    const c = new EngineClient(baseOpts(FakeWorker));
    assert.equal(c.mode, 'starting');
    assert.equal(await c.init(), 'worker');
    assert.equal(c.mode, 'worker');
    assert.equal(instances.length, 1);
    assert.ok(instances[0].url.startsWith('blob:'));
    const infos = [];
    const r = await c.search({ startFen: START_FEN, moves: [], level: 'hint', maxDepth: 4, seed: 1, onInfo: (i) => infos.push(i) });
    assert.ok(isLegal(r.uci));
    assert.ok(infos.length >= 1);
    c.dispose();
    assert.ok(instances[0].terminated);
  });

  test('falls back to a data: URL worker when the blob worker throws', async () => {
    const { FakeWorker, instances } = makeFakeWorker({ blob: 'throw' });
    const c = new EngineClient(baseOpts(FakeWorker));
    assert.equal(await c.init(), 'worker');
    assert.ok(instances[0].url.startsWith('data:text/javascript'));
    c.dispose();
  });

  test('a worker that constructs but errors asynchronously does not count', async () => {
    const { FakeWorker, instances } = makeFakeWorker({ blob: 'asyncError', data: 'silent' });
    const c = new EngineClient(baseOpts(FakeWorker));
    assert.equal(await c.init(), 'fallback');
    assert.equal(instances.length, 2);
    assert.ok(instances.every((w) => w.terminated));
    const r = await c.search({ startFen: START_FEN, moves: ['e2e4'], level: 2, seed: 1 });
    assert.ok(isLegal(r.uci, START_FEN, ['e2e4']));
  });

  test('forceFallback runs on the main thread after a frame, with timeMs capped', async () => {
    let frames = 0;
    let seenReq = null;
    const c = new EngineClient({
      forceFallback: true,
      requestFrame: (cb) => { frames++; setTimeout(cb, 0); },
      searchImpl: (req) => { seenReq = req; return { uci: 'e2e4', score: 0, mate: null, depth: 1, nodes: 1, timeMs: 0, pv: ['e2e4'] }; },
    });
    assert.equal(await c.init(), 'fallback');
    const p = c.search({ startFen: START_FEN, moves: [], level: 5 });
    assert.equal(seenReq, null, 'must not search synchronously');
    const r = await p;
    assert.equal(r.uci, 'e2e4');
    assert.equal(frames, 1);
    assert.equal(seenReq.timeMs, 400);
  });

  test('search before init() waits for init', async () => {
    const { FakeWorker } = makeFakeWorker();
    const c = new EngineClient(baseOpts(FakeWorker));
    const r = await c.search({ startFen: START_FEN, moves: [], level: 1, seed: 3 });
    assert.ok(isLegal(r.uci));
    assert.equal(c.mode, 'worker');
    c.dispose();
  });

  test('cancel rejects with .cancelled, respawns, and stale ids are ignored', async () => {
    const { FakeWorker, instances } = makeFakeWorker({ search: 'hold' });
    const c = new EngineClient(baseOpts(FakeWorker));
    await c.init();
    const w1 = instances[0];
    const pA = c.search({ startFen: START_FEN, moves: [], level: 1, seed: 1 });
    await tick();
    const idA = w1.sent.find((m) => m.type === 'search').id;
    c.cancel();
    await assert.rejects(pA, (e) => e.cancelled === true);
    assert.ok(w1.terminated);
    assert.equal(instances.length, 2);
    const w2 = instances[1];
    assert.equal(c.mode, 'worker');

    let settled = false;
    const pB = c.search({ startFen: START_FEN, moves: ['d2d4'], level: 1, seed: 2 });
    pB.then(() => { settled = true; }, () => { settled = true; });
    await tick();
    const idB = w2.sent.find((m) => m.type === 'search').id;
    assert.notEqual(idA, idB);
    w2.inject({ type: 'bestmove', id: idA, uci: 'a2a3', score: 0, mate: null, depth: 1, nodes: 1, timeMs: 1 });
    w2.inject({ type: 'info', id: idA, depth: 1, score: 0, mate: null, pv: [] });
    await tick(5);
    assert.equal(settled, false, 'stale bestmove must be ignored');
    w2.release();
    const r = await pB;
    assert.ok(isLegal(r.uci, START_FEN, ['d2d4']));
    assert.notEqual(r.uci, 'a2a3');
    c.dispose();
  });

  test('starting a new search cancels the previous one', async () => {
    const { FakeWorker } = makeFakeWorker();
    const c = new EngineClient(baseOpts(FakeWorker));
    await c.init();
    const p1 = c.search({ startFen: START_FEN, moves: [], level: 'hint', maxDepth: 3, seed: 1 });
    const p2 = c.search({ startFen: START_FEN, moves: ['e2e4'], level: 1, seed: 1 });
    await assert.rejects(p1, (e) => e.cancelled === true);
    assert.ok(isLegal((await p2).uci, START_FEN, ['e2e4']));
    c.dispose();
  });

  test('watchdog: no bestmove within budget + extra -> respawn and depth-2 main-thread result', async () => {
    const { FakeWorker, instances } = makeFakeWorker({ search: 'silent' });
    let fallbackReq = null;
    const c = new EngineClient(baseOpts(FakeWorker, {
      watchdogExtraMs: 30,
      searchImpl: (req) => {
        fallbackReq = req;
        return { uci: 'g1f3', score: 0, mate: null, depth: 2, nodes: 10, timeMs: 1, pv: ['g1f3'] };
      },
    }));
    await c.init();
    const r = await c.search({ startFen: START_FEN, moves: [], level: 4, timeMs: 10 });
    assert.equal(r.uci, 'g1f3');
    assert.equal(fallbackReq.maxDepth, 2);
    assert.equal(instances.length, 2);
    assert.ok(instances[0].terminated);
    assert.equal(c.mode, 'worker');
    c.dispose();
  });

  test('worker crash mid-search recovers with a main-thread result', async () => {
    const { FakeWorker, instances } = makeFakeWorker({ search: 'crash' });
    const c = new EngineClient(baseOpts(FakeWorker));
    await c.init();
    const r = await c.search({ startFen: START_FEN, moves: ['e2e4', 'e7e5'], level: 3, seed: 4 });
    assert.ok(isLegal(r.uci, START_FEN, ['e2e4', 'e7e5']));
    assert.equal(r.depth <= 2, true);
    assert.ok(instances[0].terminated);
    c.dispose();
  });

  test('engine errors reject (not cancelled); dispose rejects later searches', async () => {
    const { FakeWorker } = makeFakeWorker();
    const c = new EngineClient(baseOpts(FakeWorker));
    await c.init();
    await assert.rejects(c.search({ startFen: START_FEN, moves: ['e2e5'], level: 1 }), (e) => /Illegal/.test(e.message) && !e.cancelled);
    c.dispose();
    await assert.rejects(c.search({ startFen: START_FEN, moves: [], level: 1 }), /disposed/);
    c.cancel(); // no-op
  });
});
