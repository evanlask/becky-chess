// Pointer input on the 3D board: click-click and drag-and-drop moves, hover feedback, and
// click-drag orbiting when the gesture didn't start on one of your movable pieces.
// Fingers get a little more slack: a wider tap radius, a ring of nearby samples when the silhouette
// pick misses (or the square under the finger), never an accidental orbit off a grabbed piece, and a
// two-finger pinch that zooms (with a two-finger drag orbiting).
import { isTyping } from '../ui/dom.js';

const CLICK_PX = 5;
const CLICK_MS = 500;
const TOUCH_CLICK_PX = 10;
const TOUCH_CLICK_MS = 650;
// sample ring for finger picks (CSS px): a fingertip covers ~10 mm, so look ~12-24 px around it
const TOUCH_RING = [12, 22].flatMap((r) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [r * Math.cos(i * Math.PI / 4), r * Math.sin(i * Math.PI / 4)]));

// shared with attachTrackpad: Safari's gesture* events also fire for touch pinches, which the
// pointer pinch below already handles
let lastTouchAt = -1e9;
let touchesDown = 0;
const touchRecent = () => touchesDown > 0 || performance.now() - lastTouchAt < 600;
if (typeof window !== 'undefined') {
  const note = (e) => {
    if (e.pointerType !== 'touch') return;
    lastTouchAt = performance.now();
    if (e.type === 'pointerdown') touchesDown++;
    else if (e.type === 'pointerup' || e.type === 'pointercancel') touchesDown = Math.max(0, touchesDown - 1);
  };
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'pointermove']) window.addEventListener(type, note, { capture: true, passive: true });
  // iOS ignores user-scalable=no: cancelling its gesture events is what keeps the page from zooming, so
  // this guard is live from the first frame (the loading screen too), not only once the board is up
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

export function attachPointer({ canvas, world, controller }) {
  let g = null; // current gesture
  let lastHover = 0;
  const fingers = new Map(); // touch pointerId -> {x, y}
  let pinch = null; // {a, b, dist, mx, my}
  let pinchLock = false; // after a pinch, the fingers left on the glass do nothing until all lift

  const pick = (e) => controller.resolvePick(world.pick(e.clientX, e.clientY));
  const isFinger = (e) => e.pointerType === 'touch' || e.pointerType === 'pen';

  /** What a finger at (e) means: the precise pick, else a grabbable piece just beside it, else the square. */
  const fingerPick = (e) => {
    const hit = pick(e);
    if (controller.canGrab(hit.pieceSq)) return { hit, grab: hit.pieceSq };
    // with a piece in hand, a target under the finger beats a nearby piece of ours
    const sel = controller.selected;
    const isTarget = (sq) => sq && controller.targets?.some((m) => m.to === sq || m.captureSquare === sq);
    if (sel && (isTarget(hit.pieceSq) || isTarget(hit.planeSq))) return { hit, grab: null };
    for (const [dx, dy] of TOUCH_RING) {
      const h = controller.resolvePick(world.pick(e.clientX + dx, e.clientY + dy));
      if (controller.canGrab(h.pieceSq)) return { hit: { ...hit, pieceSq: h.pieceSq, hits: h.hits }, grab: h.pieceSq };
    }
    if (controller.canGrab(hit.planeSq)) return { hit, grab: hit.planeSq };
    return { hit, grab: null };
  };

  const startPinch = () => {
    const [a, b] = [...fingers.keys()];
    const A = fingers.get(a);
    const B = fingers.get(b);
    pinch = { a, b, dist: Math.max(1, Math.hypot(A.x - B.x, A.y - B.y)), mx: (A.x + B.x) / 2, my: (A.y + B.y) / 2 };
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (isFinger(e)) {
      // a primary touch means no other finger is down: whatever a pinch left behind (a lift that never
      // reached the canvas) is stale
      if (e.pointerType === 'touch' && e.isPrimary) {
        fingers.clear();
        pinch = null;
        pinchLock = false;
      }
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size >= 2) {
        // a second finger: pinch, unless a piece is already in the hand
        if (g && g.mode === 'drag') return;
        if (g) {
          // drop the gesture but keep the first finger's capture, so its lift still reaches the canvas
          // even over the HUD (and clears it from the pinch)
          g = null;
          canvas.style.cursor = 'default';
        }
        if (fingers.size === 2) startPinch();
        pinchLock = true;
        return;
      }
      if (pinchLock) return;
    }
    if (e.button !== 0 || g) return;
    const finger = isFinger(e);
    let hit;
    let grab;
    if (finger) ({ hit, grab } = fingerPick(e));
    else {
      hit = pick(e);
      grab = controller.canGrab(hit.pieceSq) ? hit.pieceSq : null;
    }
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), hit, grab, mode: grab ? 'piece' : 'orbit', moved: 0, finger };
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (grab) canvas.style.cursor = 'grabbing';
  });

  canvas.addEventListener('pointermove', (e) => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && (e.pointerId === pinch.a || e.pointerId === pinch.b)) {
      const A = fingers.get(pinch.a);
      const B = fingers.get(pinch.b);
      if (!A || !B) return;
      const dist = Math.max(1, Math.hypot(A.x - B.x, A.y - B.y));
      const mx = (A.x + B.x) / 2;
      const my = (A.y + B.y) / 2;
      if (!world.rig.swinging) {
        world.rig.zoomBy(dist / pinch.dist);
        world.rig.orbitByPixels(mx - pinch.mx, my - pinch.my);
      }
      Object.assign(pinch, { dist, mx, my });
      return;
    }
    if (g && e.pointerId === g.id) {
      const dx = e.clientX - g.lx;
      const dy = e.clientY - g.ly;
      g.lx = e.clientX;
      g.ly = e.clientY;
      g.moved = Math.max(g.moved, Math.hypot(e.clientX - g.x, e.clientY - g.y));
      if (g.mode === 'piece' && g.moved > (g.finger ? TOUCH_CLICK_PX : CLICK_PX)) {
        // a finger that grabbed a piece never spins the camera, even if the piece can't be lifted
        g.mode = controller.dragStart(g.grab) ? 'drag' : (g.finger ? 'none' : 'orbit');
      }
      if (g.mode === 'drag') controller.dragMove(e.clientX, e.clientY);
      else if (g.mode === 'orbit' && g.moved > (g.finger ? 6 : 3)) {
        world.rig.orbitByPixels(dx, dy);
        canvas.style.cursor = 'grabbing';
      }
      return;
    }
    if (e.buttons || isFinger(e)) return;
    // hover, throttled to ~60 Hz
    const now = performance.now();
    if (now - lastHover < 15) return;
    lastHover = now;
    canvas.style.cursor = controller.hoverAt(pick(e));
  });

  const finish = (e, cancelled = false) => {
    if (fingers.has(e.pointerId)) {
      fingers.delete(e.pointerId);
      if (pinch && (e.pointerId === pinch.a || e.pointerId === pinch.b)) pinch = null;
      if (!fingers.size) pinchLock = false;
    }
    if (!g || e.pointerId !== g.id) return;
    const gesture = g;
    g = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    canvas.style.cursor = 'default';
    if (gesture.mode === 'drag') {
      if (cancelled) controller.dragCancel?.();
      else controller.dragEnd();
      return;
    }
    if (cancelled) return;
    const isClick = gesture.moved < (gesture.finger ? TOUCH_CLICK_PX : CLICK_PX) && performance.now() - gesture.t < (gesture.finger ? TOUCH_CLICK_MS : CLICK_MS);
    if (!isClick) return;
    if (!gesture.hit.hits?.length && !gesture.hit.pieceSq && !gesture.hit.planeSq) {
      // off the board: maybe a kitchen prop (the dog, the clock, the neon…)
      const prop = world.pickProp(e.clientX, e.clientY);
      if (prop) {
        controller.propClicked?.(prop);
        return;
      }
    }
    // a finger that found a piece beside it taps that piece
    controller.tapAt(gesture.finger && gesture.grab ? { ...gesture.hit, pieceSq: gesture.grab } : gesture.hit);
  };
  canvas.addEventListener('pointerup', (e) => finish(e));
  canvas.addEventListener('pointercancel', (e) => finish(e, true));
  canvas.addEventListener('lostpointercapture', (e) => { if (g && e.pointerId === g.id) finish(e, true); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerleave', (e) => { if (!g && !isFinger(e)) controller.hoverAt({}); });
}

// Trackpad / wheel: pinch (ctrl+wheel in Chrome, gesture events in Safari) zooms; a two-finger
// swipe orbits; a real mouse wheel zooms. Also blocks back/forward swipe navigation.
export function attachTrackpad({ canvas, rig, settings }) {
  let gesture = false;
  let lastScale = 1;
  const isMouseWheel = (e) => e.deltaMode === 1 ||
    (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 100 && (Math.abs(e.deltaY) % 100 === 0 || Math.abs(e.deltaY) % 120 === 0));
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (rig.swinging) return;
    if (e.ctrlKey) {
      if (gesture) return; // Safari sends both; the gesture events win
      rig.zoomBy(Math.exp(-e.deltaY * 0.01));
      return;
    }
    if (isMouseWheel(e) || !settings.get('swipeOrbit')) {
      const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      rig.zoomBy(Math.exp(-d * 0.0012));
      return;
    }
    const inv = settings.get('invertOrbit') ? -1 : 1;
    // content follows the fingers: same direction as dragging the board
    rig.orbitByPixels(-e.deltaX * inv * 0.75, -e.deltaY * inv * 0.75);
  }, { passive: false });
  const onGesture = (e) => {
    e.preventDefault();
    // a touch pinch: the pointer handler zooms (and pinches on the HUD or cards zoom nothing)
    if (touchRecent()) { gesture = false; return; }
    if (e.type === 'gesturestart') { gesture = true; lastScale = 1; return; }
    if (e.type === 'gestureend') { gesture = false; return; }
    if (typeof e.scale === 'number' && e.scale > 0) {
      rig.zoomBy(e.scale / lastScale);
      lastScale = e.scale;
    }
  };
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, onGesture, { passive: false });
}

// Keyboard shortcuts. Avoids B, E, C, K, Y, A and the arrows (easter eggs listen to those).
export function attachKeyboard({ controller, ui, onMute }) {
  window.addEventListener('keydown', (e) => {
    if (isTyping()) {
      // Esc still backs out of a screen from inside its text field
      if (e.key === 'Escape' && !ui.dialogOpen() && ui.screens?.isOpen()) ui.screens.back();
      return;
    }
    if (e.altKey) return;
    const k = e.key.toLowerCase();
    const mod = e.metaKey || e.ctrlKey;
    // dialogs (confirm, promotion) sit above screens; screens (title, cards) above the game
    if (!ui.dialogOpen() && ui.screens?.isOpen()) {
      if (!mod && ui.screens.onKey(e)) e.preventDefault();
      return;
    }
    if (mod && k === 'z') {
      e.preventDefault();
      if (!ui.screens?.isOpen()) controller.undo(); // never behind the title/setup cards
      return;
    }
    if (mod) return;
    if (k === 'escape') {
      if (ui.dialogOpen()) ui.dismissDialog();
      else controller.deselect();
      return;
    }
    if (ui.dialogOpen()) return;
    if (k === 'u') controller.undo();
    else if (k === 'h') controller.hint();
    else if (k === 'f') controller.flip();
    else if (k === 'r') controller.recenter();
    else if (k === 'm') onMute?.();
    else if (k === 'n') ui.confirmNewGame();
  });
}
