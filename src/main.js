// Becky Chess: entry point. Wires the World (3D), Controller (game flow), HUD (DOM), input,
// engine client and debug hooks together, and runs the 60 fps render loop.
import './styles/main.css';
import './styles/hud.css';
import './styles/screens.css';
import './styles/phone.css';
import piecesGlb from '../assets/pieces.glb';
import blockGlb from '../assets/block.glb';
import kitchenGlb from '../assets/kitchen.glb';
import { World } from './render/world.js';
import { Controller } from './game/controller.js';
import { createSettings } from './game/settings.js';
import { createHud } from './ui/hud.js';
import { createScreens } from './ui/screens.js';
import { Showcase } from './render/showcase.js';
import { createFX } from './render/fx/index.js';
import { installFxLab } from './render/fx/lab.js'; // debug build only
import { installEggs } from './fun/eggs.js';
import { attachPointer, attachTrackpad, attachKeyboard } from './input/index.js';
import { EngineClient } from './engine/client.js';
import { Game } from './engine/index.js';
import { installDebugHook } from './debug/hook.js'; // debug build only
import { installDebugPanel } from './debug/panel.js'; // debug build only
import { COPY } from './content/copy.js';
import { isTyping } from './ui/dom.js';
import { createAudio } from './audio/index.js';
import { LADDER, guessRung, benchmark, Governor } from './render/quality.js';
import { unpackGlbs, verifyGlbs, glbReport } from './render/glbpack.js';

// __DEV__ (build.mjs define) is true only in the debug build (npm run build:debug, --dev, --watch). Every URL
// flag, the debug hook and the look-dev panels sit behind it, so the release build ignores the URL and its
// minifier drops that code. Keep each flag read as an inline `__DEV__ && params…` so it folds away.
const params = __DEV__ ? new URLSearchParams(location.search) : null;
const DEBUG = __DEV__ && params.has('debug') && !['0', 'false', 'off'].includes(params.get('debug'));
// the models are packed in the page (build.mjs): start unpacking now, in parallel with the rest of startup
unpackGlbs([blockGlb, piecesGlb, __DEV__ && params.has('nokitchen') ? null : kitchenGlb]);
const status = { phase: 'loading', fonts: 'loading', worker: 'starting', workerKind: null, errors: [], assets: null };
window.addEventListener('error', (e) => status.errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => status.errors.push('unhandled: ' + String(e.reason?.message || e.reason)));

const settings = createSettings({ params: __DEV__ ? params : null });
/** html[data-motion] for the CSS: 'reduced' or 'full' when chosen in Condiments; unset follows the OS. */
function applyMotionAttr() {
  const v = settings.get('reducedMotion');
  const root = document.documentElement;
  if (v === true || v === false) root.dataset.motion = v ? 'reduced' : 'full';
  else delete root.dataset.motion;
}
applyMotionAttr();
const canvas = document.getElementById('stage');

/** A full-screen message: no WebGL2 (fatal), or the grill relighting after a lost GPU context. */
function overlay(text, { soft = false, title = COPY.app.title } = {}) {
  const el = document.createElement('div');
  el.className = `fatal${soft ? ' soft' : ''}`;
  el.setAttribute('role', 'alert');
  el.innerHTML = '<div class="fatal-card"><span class="fatal-dog" aria-hidden="true">🌭</span><h1></h1><p></p></div>';
  el.querySelector('h1').textContent = title;
  el.querySelector('p').textContent = text;
  document.body.appendChild(el);
  return el;
}

let world;
try {
  if ((__DEV__ && params.has('nowebgl')) || !document.createElement('canvas').getContext('webgl2')) throw new Error('WebGL2 unavailable');
  world = new World({ canvas, params: __DEV__ ? params : null });
} catch (err) {
  overlay(COPY.app.noWebGL);
  throw err; // nothing else can run without a 3D context
}
const hud = createHud(document.getElementById('ui'), { settings });

// Synthesized audio (src/audio). The context unlocks on the first user gesture.
const audio = createAudio({
  settings: { master: settings.get('master'), sfx: settings.get('sfx'), music: settings.get('music'), muted: settings.get('muted') },
});
function unlockAudio() {
  window.removeEventListener('pointerdown', unlockAudio, true);
  window.removeEventListener('keydown', unlockAudio, true);
  audio.unlock().then(() => {
    if (settings.get('musicOn') && !(__DEV__ && params.has('nomusic'))) audio.music.start();
    audio.ambience.start();
  }).catch(() => { /* stays silent */ });
}
window.addEventListener('pointerdown', unlockAudio, true);
window.addEventListener('keydown', unlockAudio, true);
settings.onChange((k, v) => {
  if (k === 'muted') audio.setMuted(v);
  else if (k === 'master' || k === 'sfx' || k === 'music') audio.setVolume(k, v);
  else if (k === 'musicOn') (v ? audio.music.start() : audio.music.stop());
});

const engine = new EngineClient({
  getWorkerSource: () => document.getElementById('engine-worker-src')?.textContent || '',
  forceFallback: __DEV__ && params.has('noworker'),
});
engine.init().then((mode) => { status.worker = mode; status.workerKind = engine._kind; });

const controller = new Controller({ world, engine, ui: hud, settings, audio, game: new Game() });
hud.bind(controller);
hud.onMute = () => {
  settings.set('muted', !settings.get('muted'));
  screens.paintMute();
};
hud.onUi = () => controller.sfx('ui');
hud.onDialog = () => controller.sfx('dialog');
controller.onView = (v) => audio.music.setIntensity(v.state === 'TITLE' ? 0.45 : v.thinking ? 1 : v.result ? 0.2 : 0.6);

// ---------------------------------------------------------------- screens (title, setup, Meet the Dogs…)
const showcase = new Showcase(world);
world.showcase = showcase;
const fx = createFX({ world, onEvent: (name, info) => controller.onFx?.(name, info) });
world.fx = fx;
const TITLE_ORBIT = 0.07; // rad/s
const screens = createScreens(document.getElementById('ui'), {
  settings, hud, showcase,
  sfx: (cue) => controller.sfx(cue),
  events: {
    inGame: () => controller.state !== 'TITLE',
    gameInProgress: () => controller.state !== 'TITLE' && !controller.result && controller.game.history().length > 0,
    onFireUp: () => {
      unlockAudio();
      controller.sfx('promote');
    },
    onStart: (opts) => {
      world.rig.attract = 0;
      controller.newGame({ ...opts, wave: true });
    },
    onResume: () => {
      world.rig.attract = 0;
      controller.recenter();
      controller._emit();
    },
    onScreensChange: ({ title }) => {
      world.rig.attract = title && !settings.reducedMotion() ? TITLE_ORBIT : 0;
      hud.closeDrawers();
      layout();
      controller._emit();
    },
  },
});
hud.screens = screens;

// ---------------------------------------------------------------- Grill Power (quality)
const guess = guessRung(world.renderer);
status.gpu = guess.gpu || 'hidden';
status.quality = { rung: guess.rung, why: guess.why };
const governor = new Governor({
  rung: guess.rung,
  apply: (q) => world.setQuality(q),
  onChange: (rung, q) => { status.quality = { rung, ...q, why: 'safety net' }; },
});
/** ?tier= (debug) or the Condiments setting; 'auto' hands control to the governor. */
function applyGraphics() {
  const g = (__DEV__ && params.get('tier')) || settings.get('graphics') || 'auto';
  if (g === 'auto') {
    governor.enabled = !(__DEV__ && params.has('nogovernor'));
    world.setQuality(LADDER[governor.rung]);
  } else {
    governor.enabled = false;
    world.setQuality({ tier: g, scale: 1, bloom: g !== 'lite' });
  }
  status.quality = { ...status.quality, ...world.quality, mode: g };
}

function applySettings() {
  applyGraphics();
  applyMotionAttr();
  world.setSpeed(settings.speed(), settings.reducedMotion());
  fx.setReduced(settings.reducedMotion());
  world.setCoordsVisible(settings.get('coords'));
}
settings.onChange(() => {
  applySettings();
  controller._emit();
});

// ---------------------------------------------------------------- layout
// wide: the desktop three-column table. compact: small landscape windows (drawers + action row).
// phone: any portrait window narrower than the desktop (phones, tablets held upright): stacked bars
// around a tall board. short: landscape phones (rails either side of the board).
const PHONE_POLAR = Math.min(70, Math.max(12, Number(__DEV__ && params.get('ppolar')) || 32)); // resting camera tilt in the portrait layout (degrees, the rig's own limits)
function pickLayout(w, h) {
  if (w >= 1100 && h >= 640) return 'wide';
  if (h > w) return 'phone';
  if (h < 520) return 'short';
  return 'compact';
}
/** 'touch' when every pointer is a finger (no mouse or trackpad): hides key hints, grows targets. */
function detectInput() {
  const mq = (q) => window.matchMedia?.(q).matches;
  const touchOnly = !mq('(any-pointer: fine)') && (mq('(any-pointer: coarse)') || (navigator.maxTouchPoints || 0) > 0);
  document.documentElement.dataset.input = touchOnly ? 'touch' : 'mouse';
}
detectInput();
for (const q of ['(any-pointer: fine)', '(any-pointer: coarse)']) window.matchMedia?.(q).addEventListener?.('change', detectInput);

// an on-screen keyboard shrinks the window's height (Android resizes the layout viewport): while a text
// field has focus and only the height dropped, keep the layout picked before the keyboard came up, so a
// portrait phone doesn't flip to the landscape or compact layout under the user's thumb. Touch screens only: a desktop window keeps re-picking.
let settled = null; // { w, h, layout } from the last pick without a keyboard up
function chooseLayout(w, h) {
  if (settled && document.documentElement.dataset.input === 'touch' && isTyping() && w === settled.w && h < settled.h) return settled.layout;
  settled = { w, h, layout: pickLayout(w, h) };
  return settled.layout;
}
function layout() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const root = document.documentElement;
  root.dataset.layout = chooseLayout(w, h);
  world.rig.setDefaultPolar((root.dataset.layout === 'phone' ? PHONE_POLAR : 40) * Math.PI / 180);
  // the visible height (an on-screen keyboard shrinks it without resizing the window everywhere)
  const vv = window.visualViewport;
  root.style.setProperty('--vvh', `${Math.round(vv ? vv.height : h)}px`);
  const r = hud.slot.getBoundingClientRect();
  // same window, new slot (title <-> game): the framing glides instead of jumping
  world.resize(w, h, { x: r.left, y: r.top, w: r.width, h: r.height }, { animate: true });
}
window.addEventListener('resize', layout);
// the field let go with the keyboard still settling: re-pick once it has gone
document.addEventListener('focusout', () => setTimeout(() => { if (!isTyping()) layout(); }, 350));
window.addEventListener('orientationchange', () => setTimeout(layout, 120));
// an on-screen keyboard coming up: keep the focused text field in view once the window settles
let keepFieldTimer = 0;
function keepFieldInView() {
  clearTimeout(keepFieldTimer);
  keepFieldTimer = setTimeout(() => {
    const el = document.activeElement;
    if (el && el.tagName === 'INPUT' && el.type === 'text') el.scrollIntoView({ block: 'center' });
  }, 120);
}
window.addEventListener('resize', keepFieldInView);
window.visualViewport?.addEventListener('resize', () => {
  document.documentElement.style.setProperty('--vvh', `${Math.round(window.visualViewport.height)}px`);
  keepFieldInView();
});
new ResizeObserver(layout).observe(hud.slot);
layout();
// the phone layouts put the far-side team's plate above the board and the near side's below it
setInterval(() => hud.setSeat(world.rig.nearestSeat()), 250);

// ---------------------------------------------------------------- loop (about 60 fps: high-refresh
// displays skip alternate frames instead of doubling the GPU load; 90 Hz panels run every frame)
let last = performance.now();
let acc = 0;
let lastRender = 0;
let benching = false; // quality.js benchmark() is drawing the frames
const frameTimes = [];
world.renderer.setAnimationLoop((now) => {
  acc += Math.min(0.1, (now - last) / 1000);
  last = now;
  if (benching) { acc = 0; lastRender = 0; return; }
  if (acc < 0.011) return;
  const step = Math.min(0.05, acc);
  acc = 0;
  if (!world.board) return;
  const t0 = performance.now();
  world.frame(step);
  frameTimes.push(performance.now() - t0);
  if (frameTimes.length > 240) frameTimes.shift();
  if (lastRender) governor.frame(now - lastRender);
  lastRender = now;
});

// ---------------------------------------------------------------- lost GPU context ("Relighting the grill…")
let lostOverlay = null;
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  status.contextLost = (status.contextLost || 0) + 1;
  lostOverlay ??= overlay(COPY.app.contextLost, { soft: true });
});
canvas.addEventListener('webglcontextrestored', () => {
  world.onContextRestored();
  governor.reset(3);
  lostOverlay?.remove();
  lostOverlay = null;
});

// ---------------------------------------------------------------- fonts
const FONT_PROBES = ['32px "Luckiest Guy"', '16px Fredoka', '600 16px Fredoka', '24px Pacifico'];
Promise.all(FONT_PROBES.map((f) => document.fonts.load(f))).then(() => {
  const missing = FONT_PROBES.filter((f) => !document.fonts.check(f));
  status.fonts = missing.length ? 'missing: ' + missing.join(', ') : 'ok';
});

const eggs = installEggs({ controller, world });

// ---------------------------------------------------------------- idle doze: 60 s without input and the
// franks nod off; any input wakes them (?doze=N shortens the wait for tests)
const DOZE_AFTER = Number(__DEV__ && params.get('doze')) || 60;
let lastMove = null;
const activity = (e) => {
  if (e.type === 'pointermove') {
    // ignore sub-pixel jitter from a resting hand
    if (lastMove && Math.abs(e.clientX - lastMove.x) + Math.abs(e.clientY - lastMove.y) < 12) return;
    lastMove = { x: e.clientX, y: e.clientY };
  }
  controller.noteActivity();
};
for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel']) window.addEventListener(type, activity, { capture: true, passive: true });
setInterval(() => controller.tickIdle(performance.now(), DOZE_AFTER), 1000);

// window.beckyChess drives the E2E suites and the look-dev tools, all of which load with ?debug
if (__DEV__ && DEBUG) installDebugHook({ controller, world, engine, status, settings, hud, audio, frameTimes, screens, showcase, fx, eggs });

// ---------------------------------------------------------------- boot
// URL params that start a game straight away (tests, bookmarks): ?mode=2p ?level=3 ?side=b ?fen=… ?play
const SKIP_TITLE = __DEV__ && ['mode', 'level', 'side', 'fen', 'play'].some((k) => params.has(k));

/** ?fen=: a position that doesn't parse falls back to the start instead of leaving an empty board. */
function bootFen() {
  const fen = __DEV__ && params.get('fen');
  if (!fen) return undefined;
  try {
    new Game(fen);
    return fen;
  } catch {
    status.badFen = fen;
    return undefined;
  }
}

async function boot() {
  if (!SKIP_TITLE) screens.showTitle({ phase: 'loading' });
  screens.setProgress(0.15);
  await world.load(piecesGlb, blockGlb, kitchenGlb);
  status.assets = { glb: world.glbKeys, packed: glbReport };
  if (__DEV__ && DEBUG) verifyGlbs([blockGlb, piecesGlb, kitchenGlb]);
  fx.init(); // raindogs need the loaded assets; before warmup so their programs compile now
  await world.warmup(); // compile every program now (parallel where the browser supports it)
  screens.setProgress(0.7);
  applySettings();
  layout();
  attachPointer({ canvas, world, controller });
  attachTrackpad({ canvas, rig: world.rig, settings });
  attachKeyboard({ controller, ui: hud, onMute: hud.onMute });
  // portraits render a few per frame; the UI shows glyphs until they land
  // (plus Corny, for the secret menu in Meet the Dogs once Corn Dog Mode is found)
  showcase.renderPortraits(['K', 'Q', 'B', 'N', 'R', 'P', ...(world.assets?.has?.('C_mustard') ? ['C'] : [])]).then(() => {
    hud.setPortraits((type, color) => showcase.portrait(type, color));
    screens.refreshPortraits();
    status.portraits = showcase.portraits.size;
  });
  if (__DEV__ && SKIP_TITLE) {
    const level = Number(params.get('level') || settings.get('level') || 2);
    const side = params.get('side') === 'b' ? 'b' : 'w';
    await controller.newGame({
      mode: params.get('mode') === '2p' ? '2p' : 'ai', level, human: side,
      fen: bootFen(), animate: false,
      names: params.get('mode') === '2p'
        ? { w: settings.get('name1') || COPY.setup.p1Default, b: settings.get('name2') || COPY.setup.p2Default }
        : { [side]: settings.get('nameVsAi') || COPY.setup.defaultName },
    });
  } else {
    await controller.showTitleBoard();
    world.rig.swingTo(0.6, { polar: 66 * Math.PI / 180, zoom: 0.8, duration: 0 });
    screens.ready();
  }
  // measure this device once the scene is up, and settle on a Grill Power rung
  // a setting chosen while the benchmark runs wins: the benchmark stops and its answer is dropped
  const graphicsChosen = () => !!(__DEV__ && params.get('tier')) || (settings.get('graphics') || 'auto') !== 'auto';
  if (!graphicsChosen() && guess.rung < 5 && !(__DEV__ && params.has('nobench'))) {
    // portraits wait: their jobs run inside World.frame and cost ~10 ms each, which the timings would count
    // the benchmark draws every frame while it runs (one batch per animation frame), so the loop stands aside
    const jobs = showcase.jobs.splice(0);
    benching = true;
    const b = await benchmark(world.renderer, (q) => world.setQuality(q), (dt) => world.frame(dt), guess.rung, { floor: guess.floor, aborted: graphicsChosen }).finally(() => { benching = false; });
    showcase.jobs.unshift(...jobs);
    if (graphicsChosen()) applyGraphics();
    else {
      // phones and tablets stay conservative whatever a short benchmark says: they throttle when warm
      if (b.rung < guess.floor) {
        b.ms.capped = b.rung;
        b.rung = guess.floor;
        world.setQuality(LADDER[b.rung]);
      }
      governor.rung = governor.ceiling = b.rung;
      governor.reset(3);
      status.quality = { rung: b.rung, ...LADDER[b.rung], why: `bench ${JSON.stringify(b.ms)}`, mode: 'auto' };
    }
  }
  status.phase = 'ready';
  if (__DEV__ && DEBUG && params.has('fxlab')) installFxLab({ world, fx, controller });
}
boot().catch((err) => {
  status.phase = 'error';
  status.errors.push('boot: ' + err.message);
  console.error(err);
});

if (__DEV__ && DEBUG) installDebugPanel({ controller, world, status });
