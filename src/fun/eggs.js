// Easter eggs (keyboard shortcuts deliberately avoid these keys):
//   type B-E-C-K-Y anywhere (outside text fields), or click the neon sign 3 times quickly: hot-dog rain
//   the Konami code (up up down down left right left right B A): Corn Dog Mode on/off
//   ...or without keys: swipe up up down down left right left right anywhere, then tap the title
//   logo (BECKY CHESS) twice
import { COPY } from '../content/copy.js';
import { S } from '../game/controller.js';
import { isTyping } from '../ui/dom.js';

export function installEggs({ controller, world }) {
  let raining = false;

  function rain() {
    if (raining || !controller.fxOn) return false;
    raining = true;
    controller.stats.rain = (controller.stats.rain || 0) + 1;
    controller.sfx('rain');
    controller.ui.pop(COPY.eggs.rain, { x: window.innerWidth / 2, y: window.innerHeight * 0.26 }, 'special');
    world.fx.rain({ count: 48, duration: 6 }).then(() => { raining = false; }, () => { raining = false; });
    return true;
  }

  /** Corn Dog Mode: every piece becomes a corn dog sized to its rank, with a letter badge. */
  async function cornDog(on = !world.cornDog) {
    await controller.waitIdle(4000);
    // not while a pawn waits on the promotion dialog or a piece is in the hand: they hold the old actors
    if (controller.pendingPromo || controller.state === S.PROMO || controller.state === S.DRAGGING || world.drag) return false;
    if (!world.setCornDog(on)) return false;
    controller.stats.cornDog = on;
    controller.sfx(on ? 'promote' : 'undo');
    controller.ui.pop(on ? COPY.eggs.cornOn : COPY.eggs.cornOff, { x: window.innerWidth / 2, y: window.innerHeight * 0.26 }, 'special');
    return true;
  }

  const KONAMI = 'ArrowUp,ArrowUp,ArrowDown,ArrowDown,ArrowLeft,ArrowRight,ArrowLeft,ArrowRight,b,a';
  const keys = [];
  let typed = '';
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTyping()) return;
    keys.push(e.key.length === 1 ? e.key.toLowerCase() : e.key);
    if (keys.length > 10) keys.shift();
    if (keys.join(',') === KONAMI) {
      keys.length = 0;
      cornDog();
      return;
    }
    if (e.key.length !== 1) return;
    typed = (typed + e.key.toUpperCase()).slice(-5);
    if (typed === 'BECKY') {
      typed = '';
      rain();
    }
  });

  // the swipe Konami: eight quick flicks, then two taps on the logo (title screen or the HUD brand)
  const SWIPES = 'U,U,D,D,L,R,L,R,T,T';
  const flicks = [];
  let down = null;
  const flickStart = (x, y) => { down = { x, y, t: performance.now() }; };
  const flickEnd = (x, y, target) => {
    if (!down) return;
    const dx = x - down.x;
    const dy = y - down.y;
    const dt = performance.now() - down.t;
    down = null;
    let tok = null;
    const dist = Math.hypot(dx, dy);
    if (dist >= 40 && dt < 700) tok = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : (dy > 0 ? 'D' : 'U');
    else if (dist < 12 && target?.closest?.('.title-word, .logo')) tok = 'T';
    if (!tok) return;
    flicks.push(tok);
    if (flicks.length > 10) flicks.shift();
    if (flicks.join(',') === SWIPES) {
      flicks.length = 0;
      cornDog();
    }
  };
  // fingers through touch events (they keep coming while a panel scrolls; pointer events get cancelled),
  // a mouse or pen through pointer events
  const opt = { capture: true, passive: true };
  window.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { down = null; return; }
    flickStart(e.touches[0].clientX, e.touches[0].clientY);
  }, opt);
  window.addEventListener('touchend', (e) => {
    const p = e.changedTouches[0];
    if (p && !e.touches.length) flickEnd(p.clientX, p.clientY, document.elementFromPoint(p.clientX, p.clientY));
  }, opt);
  window.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch' && e.isPrimary) flickStart(e.clientX, e.clientY); }, opt);
  window.addEventListener('pointerup', (e) => { if (e.pointerType !== 'touch' && e.isPrimary) flickEnd(e.clientX, e.clientY, e.target); }, opt);

  let neon = [];
  const prev = controller.onProp;
  controller.onProp = (name) => {
    prev?.(name);
    if (name !== 'neon') return;
    const now = performance.now();
    neon = neon.filter((t) => now - t < 2000);
    neon.push(now);
    if (neon.length >= 3) {
      neon = [];
      rain();
    }
  };

  return { rain, cornDog, get raining() { return raining; } };
}
