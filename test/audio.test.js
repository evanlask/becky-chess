// Audio module tests (Node, no browser). Verifies the module imports and runs without touching
// window/document/AudioContext until unlock(), the API shape, pre-unlock no-ops, cue-table
// completeness, and (against a strict fake AudioContext) that every cue builds a valid graph,
// uses sane automation and disconnects every node when its sources end.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const CONTRACT_CUES = ['select', 'deselect', 'hop', 'land', 'capture', 'check', 'castle', 'promote', 'illegal', 'win', 'lose', 'draw',
  'hint', 'undo', 'ui', 'dialog', 'poke', 'bark', 'squirt', 'buzz', 'cuckoo', 'rain', 'confetti', 'snore'];

// ---------------------------------------------------------------- traps on browser globals
const touched = [];
const TRAPPED = ['window', 'document', 'AudioContext', 'webkitAudioContext', 'OfflineAudioContext'];
function installTraps() {
  for (const k of TRAPPED) {
    Object.defineProperty(globalThis, k, { configurable: true, get() { touched.push(k); return undefined; } });
  }
}
function removeTraps() { for (const k of TRAPPED) delete globalThis[k]; }

// ---------------------------------------------------------------- strict fake Web Audio
class FakeParam {
  constructor(ctx, v = 0) { this.ctx = ctx; this.value = v; this.events = 0; }
  _chk(v, t) {
    assert.ok(Number.isFinite(v), `param value must be finite, got ${v}`);
    assert.ok(Number.isFinite(t) && t >= 0, `param time must be finite and >= 0, got ${t}`);
    this.events++;
    this.ctx.events++;
  }
  setValueAtTime(v, t) { this._chk(v, t); return this; }
  linearRampToValueAtTime(v, t) { this._chk(v, t); return this; }
  exponentialRampToValueAtTime(v, t) { this._chk(v, t); assert.ok(v > 0, `exponential ramp to ${v}`); return this; }
  setTargetAtTime(v, t, tc) { this._chk(v, t); assert.ok(tc > 0); return this; }
  cancelScheduledValues(t) { assert.ok(Number.isFinite(t)); return this; }
}
class FakeNode {
  constructor(ctx) { this.ctx = ctx; this.outs = new Set(); ctx.liveNodes.add(this); }
  connect(dest) {
    assert.ok(dest instanceof FakeNode || dest instanceof FakeParam, 'connect target must be a node or param');
    this.outs.add(dest);
    return dest;
  }
  disconnect() { this.outs.clear(); this.ctx.liveNodes.delete(this); }
}
class FakeSource extends FakeNode {
  constructor(ctx) { super(ctx); this.started = null; this.stopped = null; this.onended = null; }
  start(t = 0, offset) {
    assert.equal(this.started, null, 'start() called twice');
    assert.ok(Number.isFinite(t) && t >= 0);
    if (offset !== undefined) assert.ok(Number.isFinite(offset) && offset >= 0);
    this.started = t;
    this.ctx.sources.add(this);
  }
  stop(t = 0) {
    assert.notEqual(this.started, null, 'stop() before start()');
    assert.ok(Number.isFinite(t) && t >= this.started, `stop(${t}) before start(${this.started})`);
    this.stopped = t;
  }
}
class FakeContext {
  constructor(opts) {
    this.opts = opts;
    this.sampleRate = 48000;
    this.currentTime = 0;
    this.state = 'suspended';
    this.events = 0;
    this.liveNodes = new Set();
    this.sources = new Set();
    this.destination = new FakeNode(this);
    this.liveNodes.delete(this.destination);
    FakeContext.last = this;
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
  _gainLike(extra = {}) { const n = new FakeNode(this); Object.assign(n, extra); return n; }
  createGain() { return this._gainLike({ gain: new FakeParam(this, 1) }); }
  createStereoPanner() { return this._gainLike({ pan: new FakeParam(this, 0) }); }
  createBiquadFilter() { return this._gainLike({ type: 'lowpass', frequency: new FakeParam(this, 350), Q: new FakeParam(this, 1), gain: new FakeParam(this, 0) }); }
  createWaveShaper() { return this._gainLike({ curve: null, oversample: 'none' }); }
  createDynamicsCompressor() {
    return this._gainLike({ threshold: new FakeParam(this), ratio: new FakeParam(this), knee: new FakeParam(this), attack: new FakeParam(this), release: new FakeParam(this) });
  }
  createOscillator() {
    const o = new FakeSource(this);
    o.type = 'sine';
    o.frequency = new FakeParam(this, 440);
    o.detune = new FakeParam(this, 0);
    o.setPeriodicWave = (w) => { assert.ok(w && w.fake); o.type = 'custom'; };
    return o;
  }
  createBufferSource() {
    const s = new FakeSource(this);
    s.buffer = null; s.loop = false;
    s.playbackRate = new FakeParam(this, 1);
    return s;
  }
  createBuffer(ch, len, sr) {
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    return { numberOfChannels: ch, length: len, sampleRate: sr, getChannelData: (c) => data[c] };
  }
  createPeriodicWave(real, imag) { assert.equal(real.length, imag.length); return { fake: true }; }
  /** Advance time and fire 'ended' on every source whose stop time has passed. */
  advance(dt) {
    this.currentTime += dt;
    for (const s of [...this.sources]) {
      if (s.stopped !== null && s.stopped <= this.currentTime) {
        this.sources.delete(s);
        if (typeof s.onended === 'function') s.onended();
      }
    }
  }
}

// ---------------------------------------------------------------- tests
let mod;
before(async () => {
  installTraps();
  mod = await import('../src/audio/index.js');
});
after(() => removeTraps());

describe('import and pre-unlock behavior', () => {
  test('module imports without touching browser globals', () => {
    assert.deepEqual(touched, []);
    assert.equal(typeof mod.createAudio, 'function');
  });

  test('API shape', () => {
    const a = mod.createAudio({ settings: { master: 0.5, sfx: 0.6, music: 0.3, muted: false } });
    for (const k of ['unlock', 'play', 'setVolume', 'setMuted', 'state', 'dispose']) assert.equal(typeof a[k], 'function', k);
    for (const k of ['start', 'stop', 'setIntensity']) assert.equal(typeof a.music[k], 'function', 'music.' + k);
    for (const k of ['start', 'stop']) assert.equal(typeof a.ambience[k], 'function', 'ambience.' + k);
    assert.equal(a.music.playing, false);
    assert.ok(Array.isArray(a.log));
    const s = a.state();
    assert.deepEqual(Object.keys(s).sort(), ['ambiencePlaying', 'contextState', 'musicPlaying', 'muted', 'unlocked', 'volumes']);
    assert.deepEqual(s.volumes, { master: 0.5, sfx: 0.6, music: 0.3 });
    assert.deepEqual(touched, []);
  });

  test('defaults match the contract', () => {
    const s = mod.createAudio().state();
    assert.deepEqual(s.volumes, { master: 0.8, sfx: 0.8, music: 0.45 });
    assert.equal(s.muted, false);
    assert.equal(s.unlocked, false);
    assert.equal(s.contextState, 'none');
  });

  test('calls before unlock are silent no-ops; settings are remembered', () => {
    const a = mod.createAudio();
    const warn = console.warn;
    let warned = 0;
    console.warn = () => { warned++; };
    try {
      a.play('capture', { pan: 0.3 });
      a.play('nope');
      a.play();
      a.music.start();
      a.music.setIntensity(0.9);
      a.ambience.start();
      a.music.stop();
      a.ambience.stop();
      a.setVolume('music', 0.2);
      a.setVolume('sfx', 7);
      a.setVolume('bogus', 0.1);
      a.setMuted(true);
      a.dispose();
    } finally { console.warn = warn; }
    assert.equal(warned, 0);
    assert.equal(a.log.length, 0);
    const s = a.state();
    assert.equal(s.musicPlaying, false);
    assert.equal(s.ambiencePlaying, false);
    assert.equal(s.muted, true);
    assert.deepEqual(s.volumes, { master: 0.8, sfx: 1, music: 0.2 });
    assert.deepEqual(touched, []);
  });

  test('unlock without Web Audio resolves and stays locked', async () => {
    const a = mod.createAudio();
    await a.unlock();
    assert.equal(a.state().unlocked, false);
    a.play('ui');
    assert.equal(a.log.length, 0);
  });
});

describe('cue table', () => {
  test('every contract cue is defined, and nothing extra', () => {
    assert.deepEqual([...mod.CUE_NAMES].sort(), [...CONTRACT_CUES].sort());
  });
  test('entries are well formed', () => {
    for (const n of mod.CUE_NAMES) {
      const c = mod.CUES[n];
      assert.equal(typeof c.fn, 'function', n);
      assert.ok(c.dur > 0 && c.dur < 5, `${n} dur`);
      assert.ok(c.trim > 0 && c.trim < 4, `${n} trim`);
      assert.ok(typeof c.desc === 'string' && c.desc.length > 0, `${n} desc`);
      assert.ok(Number.isFinite(mod.TARGET_PEAK_DB[n]) && mod.TARGET_PEAK_DB[n] <= -3, `${n} target`);
    }
  });
  test('table durations for win, lose and rain follow the contract', () => {
    assert.ok(Math.abs(mod.CUES.win.dur - 2.5) <= 0.75);
    assert.ok(Math.abs(mod.CUES.lose.dur - 2.5) <= 0.75);
    assert.ok(Math.abs(mod.CUES.rain.dur - 3) <= 0.9);
  });
});

describe('with a fake AudioContext', () => {
  let a;
  let ctx;
  before(async () => {
    removeTraps();
    globalThis.AudioContext = FakeContext;
    a = mod.createAudio({ settings: { muted: false } });
    await a.unlock();
    ctx = FakeContext.last;
  });
  after(() => { a.dispose(); delete globalThis.AudioContext; installTraps(); });

  test('unlock creates and resumes the context; idempotent', async () => {
    assert.equal(ctx.state, 'running');
    await a.unlock();
    assert.equal(FakeContext.last, ctx, 'no second context');
    const s = a.state();
    assert.equal(s.unlocked, true);
    assert.equal(s.contextState, 'running');
  });

  test('every cue builds a valid graph and fully disconnects when it ends', () => {
    const baseNodes = ctx.liveNodes.size;
    for (const n of mod.CUE_NAMES) {
      for (const opts of [undefined, { intensity: 1, pan: -1, pitch: 12, variant: 1 }, { intensity: 0, pan: 1, pitch: -12, variant: 3 }]) {
        a.play(n, opts);
      }
    }
    const st = a.debug.stats();
    assert.equal(st.voices, mod.CUE_NAMES.length * 3);
    assert.ok(ctx.liveNodes.size > baseNodes);
    for (let i = 0; i < 80; i++) ctx.advance(0.05);
    assert.equal(a.debug.stats().voices, 0, 'all voices closed');
    assert.equal(a.debug.stats().nodes, 0, 'all tracked nodes released');
    assert.equal(ctx.liveNodes.size, baseNodes, 'no nodes left connected');
  });

  test('log records play() calls and caps at 64', () => {
    a.log.length = 0;
    a.play('hop', { variant: 1 });
    assert.equal(a.log.at(-1).cue, 'hop');
    assert.deepEqual(a.log.at(-1).opts, { variant: 1 });
    assert.ok(Number.isFinite(a.log.at(-1).t));
    for (let i = 0; i < 100; i++) a.play('ui');
    assert.equal(a.log.length, 64);
    for (let i = 0; i < 20; i++) ctx.advance(0.05);
  });

  test('unknown cues warn once and never throw', () => {
    const warn = console.warn;
    const msgs = [];
    console.warn = (m) => msgs.push(m);
    try {
      a.play('kielbasa');
      a.play('kielbasa');
      a.play(undefined);
      a.play('capture', 'not an object');
      a.play('capture', { intensity: NaN, pan: Infinity, pitch: 'x', variant: -3 });
    } finally { console.warn = warn; }
    assert.equal(msgs.filter((m) => String(m).includes('kielbasa')).length, 1);
    for (let i = 0; i < 20; i++) ctx.advance(0.05);
    assert.equal(a.debug.stats().voices, 0);
  });

  test('volumes, mute and state', () => {
    a.setVolume('master', 0.5);
    a.setMuted(true);
    let s = a.state();
    assert.equal(s.volumes.master, 0.5);
    assert.equal(s.muted, true);
    a.setMuted(false);
    s = a.state();
    assert.equal(s.muted, false);
  });

  test('music starts, logs, keeps its bar count across restarts, and schedules ahead', async () => {
    a.log.length = 0;
    a.music.start();
    assert.equal(a.music.playing, true);
    assert.equal(a.state().musicPlaying, true);
    assert.equal(a.log.at(-1).cue, 'music:start');
    // let the 25 ms scheduler run against advancing time
    for (let i = 0; i < 20; i++) { ctx.advance(0.05); await new Promise((r) => setTimeout(r, 2)); }
    await new Promise((r) => setTimeout(r, 30));
    const step1 = a.debug.musicStep;
    assert.ok(step1 > 0, 'scheduled some steps');
    a.music.setIntensity(1);
    a.music.stop();
    assert.equal(a.music.playing, false);
    assert.equal(a.log.at(-1).cue, 'music:stop');
    await new Promise((r) => setTimeout(r, 500));
    const step2 = a.debug.musicStep;
    a.music.start();
    for (let i = 0; i < 4; i++) { ctx.advance(0.05); await new Promise((r) => setTimeout(r, 30)); }
    assert.ok(a.debug.musicStep >= step2, 'bar count continues');
    a.music.stop();
    await new Promise((r) => setTimeout(r, 500));
    for (let i = 0; i < 40; i++) ctx.advance(0.1);
    assert.equal(a.debug.stats().voices, 0, 'music voices all closed after stop');
  });

  test('ambience starts and stops cleanly', async () => {
    a.ambience.start();
    assert.equal(a.state().ambiencePlaying, true);
    for (let i = 0; i < 6; i++) { ctx.advance(0.05); await new Promise((r) => setTimeout(r, 65)); }
    assert.ok(a.debug.stats().voices > 0);
    a.ambience.stop();
    assert.equal(a.state().ambiencePlaying, false);
    for (let i = 0; i < 30; i++) ctx.advance(0.1);
    assert.equal(a.debug.stats().voices, 0);
  });

  test('dispose closes the context and returns to the locked state', () => {
    const b = mod.createAudio();
    return b.unlock().then(() => {
      const c = FakeContext.last;
      b.music.start();
      b.dispose();
      assert.equal(c.state, 'closed');
      assert.equal(b.state().unlocked, false);
      assert.equal(b.music.playing, false);
    });
  });
});
