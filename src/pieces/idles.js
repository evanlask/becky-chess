// Per-type procedural animation for the cast ("idles" plus reactions to hops and moods).
// PieceActor.update() poses `body` (breath, sway, squash, moods) and then calls runIdle(actor, ctx)
// once per frame. Pose part bones here with actor._pose(bone, rx, ry, rz, sx, sy, sz, px, py, pz);
// it is RELATIVE to the bone's rest pose (authored in Blender), in the bone's local frame.
//
// ctx (reused object, read-only):
//   t         seconds since start (shared clock)   dt  frame time (s)   ph  per-actor random phase
//   air       0..1 hop arc (sin), 0 on the ground  squash  -1 crouch .. +1 stretch (hop phases)
//   landed    true on the frame a hop/tumble lands launched  true on the frame a hop leaves the ground
//   hopping   a hop is in progress                 tumbling  being tossed into the Doggy Bag
//   cue       one-frame reaction or null: 'capture' (this piece just bit a victim, on landing), 'castle'
//             (king and rook both), 'promote' (a freshly graduated piece popping in), 'poke' (clicked
//             when it can't move / poked in Meet the Dogs), 'spin' (Meet poke with a pirouette), 'cheer'
//             (the winners' victory hops are about to start), plus 'select' / 'deselect' (picked
//             up / put back), 'threatened' (the selected enemy could capture me), 'check' (king), 'illegal'
//             (no-no shake), 'hint' (me! me!), 'gameStart' (morning stretch, desynced 0..0.6 s),
//             'defeat' (losing side; held sulk until gameStart / a hop / slump), 'wake' (startle from a doze).
//             'deselect', 'threatened', 'check', 'illegal' and 'hint' are ignored mid-hop/tumble/drag.
//   _doze     0..1 dozing (PieceActor closes the eyes and tips the body): parts droop, 0.5 Hz snore,
//             no personality beats. actor.model (Corn Dog Mode: the rig's type) picks the idle function.
// actor fields worth reading: type, team, color, bones (by name), sockets, rng(), idle (scratch
// object for per-actor state), lift (selected/hover 0..0.12), dragging, shake (in check, decays),
// tremble (threatened 0..0.6), _slump (draw 0..1), _topple (mated king 0..1), face (EyeSystem
// handle: .squint, .jiggle(a), .blinkNow()).
// Keep it cheap: no allocations per frame (reuse the scratch object `actor.idle`).
//
// Bone frames (measured in-engine): every part bone's rest frame is aligned with the piece:
//   +X = the character's left, +Y = up, +Z = forward (toward the face).
//   rx > 0 tips an upright part forward and swings a hanging part (arm, ear, earring, leg) backward.
//   rz > 0 tips an upright part toward -X (its right) and swings a hanging +X part (…_L) outward.
//   ry > 0 turns a part to its left.
//
// Building blocks below: damped springs (fixed 1/240 s substeps, stable from 1/240 to 1/20 s frames),
// a motion sensor (the piece's own acceleration and yaw rate drive lagging parts, so pendulums swing on
// hops, drags and turntable flicks), cue timelines (I.cue / I.ct), and "personality beats" (I.beat /
// I.bt: a short gesture every few seconds, desynchronized per actor via rng()).
// Reduced motion (actor.reduced): amplitudes are halved and the fast wiggles (stache twitch, sniffs,
// nozzle wiggle, spatula flips, wag bursts) are skipped or slowed down.
import { Quaternion, Euler } from 'three';

const _q = new Quaternion();
const _e = new Euler();
const TAU = Math.PI * 2;
const H = 1 / 240; // spring substep

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const sm = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** Trapezoid envelope 0..1 over [0, d]: smooth rise over r, smooth fall over the last f seconds. */
const env = (t, d, r = 0.15, f = 0.25) => (t <= 0 || t >= d ? 0 : Math.min(sm(t / r), sm((d - t) / f)));
/** Half-sine bump over [0, d]. */
const bump = (t, d) => (t <= 0 || t >= d ? 0 : Math.sin((t / d) * Math.PI));
const backOut = (u, s = 1.7) => 1 + (s + 1) * (u - 1) ** 3 + s * (u - 1) ** 2;
/** A full turn over [0, d] with a little overshoot (0 outside, which is the same pose as TAU). */
const twirl = (t, d) => (t <= 0 || t >= d ? 0 : TAU * backOut(t / d));
const wrap = (x) => ((x + Math.PI) % TAU + TAU) % TAU - Math.PI;

// ------------------------------------------------------------------ springs
const sp = () => ({ x: 0, v: 0 });
/** Counters for the E2E (a reset means a spring blew up and was caught). */
export const IDLE_STATS = { resets: 0 };

/** Damped spring toward `target` (f in Hz, z damping ratio), its value kept within ±m with a soft
 *  bounce (so lagging parts never flip over, however hard a piece is shaken). Returns the new value. */
function spring(s, target, f, z, dt, m = 50) {
  if (dt <= 0) return s.x;
  const w = TAU * f;
  const k = w * w;
  const d = 2 * z * w;
  let n = Math.ceil(dt / H - 1e-6);
  if (n > 12) n = 12;
  const h = dt / n;
  let x = s.x;
  let v = s.v;
  for (let i = 0; i < n; i++) {
    v += (k * (target - x) - d * v) * h;
    x += v * h;
  }
  if (x > m) { x = m; if (v > 0) v *= -0.3; } else if (x < -m) { x = -m; if (v < 0) v *= -0.3; }
  if (x !== x || v !== v) { x = v = 0; IDLE_STATS.resets++; } // never let a bad frame poison a pose
  s.x = x;
  s.v = v;
  return x;
}

// ------------------------------------------------------------------ shared per-frame state
/** The piece's own motion this frame, in its local (yawed) frame: velocity change lx/lz (m/s),
 *  yaw rate wy (rad/s) and its change dw. Teleports (place, showcase swaps) read as zero. */
function sense(a, c, I) {
  const o = a.object;
  const p = o.position;
  const y = o.rotation.y;
  const dt = c.dt;
  if (I.px === undefined || dt <= 0) {
    if (I.px === undefined) {
      I.px = p.x;
      I.pz = p.z;
      I.yaw = y;
      I.vx = I.vz = I.wy = 0;
    }
    I.lx = I.lz = I.dw = I.fwd = I.lat = 0;
    return;
  }
  const dx = p.x - I.px;
  const dz = p.z - I.pz;
  let vx = clamp(dx / dt, -12, 12);
  let vz = clamp(dz / dt, -12, 12);
  if (dx * dx + dz * dz > 0.25) vx = vz = I.vx = I.vz = 0;
  const ax = clamp(vx - I.vx, -1.5, 1.5);
  const az = clamp(vz - I.vz, -1.5, 1.5);
  I.vx = vx;
  I.vz = vz;
  I.px = p.x;
  I.pz = p.z;
  let dy = wrap(y - I.yaw);
  if (dy > 1 || dy < -1) dy = 0;
  const wy = clamp(dy / dt, -16, 16);
  I.dw = clamp(wy - I.wy, -4, 4);
  I.wy = wy;
  I.yaw = y;
  const cs = Math.cos(y);
  const sn = Math.sin(y);
  I.lx = ax * cs - az * sn;
  I.lz = ax * sn + az * cs;
  I.fwd = vx * sn + vz * cs; // velocity in the piece's frame (forward / toward its left)
  I.lat = vx * cs - vz * sn;
}

const CUE_LEN = {
  capture: 1.9, castle: 1.6, promote: 1.6, poke: 1.3, spin: 1.4, cheer: 2.6,
  select: 0.9, deselect: 0.9, threatened: 1.0, check: 1.7, illegal: 0.8, hint: 1.7, gameStart: 2.3, defeat: 1.4, wake: 1.1,
};
/** Cues that are dropped while the piece is hopping, tumbling or being dragged. */
const CALM_ONLY = { deselect: 1, threatened: 1, check: 1, illegal: 1, hint: 1 };

function cueState(a, c, I) {
  const cue = c.cue;
  if (cue && !(CALM_ONLY[cue] && (c.hopping || c.tumbling || a.dragging))) {
    I.cue = cue;
    // the board wakes up at a new game in a ragged ripple, not in lockstep
    I.ct = cue === 'gameStart' ? -a.rng() * 0.6 : 0;
    I.beat = -1;
    if (cue === 'defeat') { I.def = true; I.defT = 0; }
    if (cue === 'gameStart' || cue === 'cheer') I.def = false;
    if (cue === 'wake' && a.face?.jiggle) a.face.jiggle(1);
  } else if (I.cue) {
    I.ct += c.dt;
    if (I.ct > (CUE_LEN[I.cue] ?? 1.5)) I.cue = null;
  }
  if (c.launched) I.def = false; // hopping home for a new game / an undo ends the sulk
}

/** Shared mood envelopes for the one-shot cues and the continuous moods, computed once per frame into
 *  I.m so every type can layer them onto its own parts:
 *    sel   'select' perk-up 0..1         dsl  'deselect' shrug 0..1      thr  'threatened' gulp 0..1
 *    chk   'check' yikes 0..1            no   'illegal' no-no shake ±1   nev  its envelope 0..1
 *    hint  'hint' me!-me! 0..1           wave its waving phase ±1        gs   'gameStart' stretch 0..1
 *    wake  'wake' startle 0..1           shk  its shake-off ±1 (0 if reduced)
 *    dfw   defeat sulk 0..1 (held; fades to a milder 0.55 after ~6 s; off when slumping or toppled)
 *    dz    doze 0..1 (actor._doze)       snore  slow 0.5 Hz breathing ±dz */
function moods(a, c, I, R) {
  const M = (I.m ??= { sel: 0, dsl: 0, thr: 0, chk: 0, no: 0, nev: 0, hint: 0, wave: 0, gs: 0, wake: 0, shk: 0, dfw: 0, dz: 0, snore: 0 });
  const cue = I.cue;
  const ct = I.ct;
  M.sel = cue === 'select' ? env(ct, 0.75, 0.05, 0.45) : 0;
  M.dsl = cue === 'deselect' ? bump(ct, 0.8) : 0;
  M.thr = cue === 'threatened' ? env(ct, 0.9, 0.04, 0.5) : 0;
  M.chk = cue === 'check' ? env(ct, 1.6, 0.05, 0.7) : 0;
  M.nev = cue === 'illegal' ? env(ct, 0.62, 0.04, 0.2) : 0;
  M.no = M.nev ? Math.sin(ct * TAU * (R ? 2 : 4)) * M.nev : 0;
  M.hint = cue === 'hint' ? env(ct, 1.6, 0.15, 0.35) : 0;
  M.wave = M.hint ? Math.sin(ct * TAU * (R ? 1.2 : 2.6)) : 0;
  M.gs = cue === 'gameStart' ? env(ct, 1.6, 0.45, 0.6) : 0;
  M.wake = cue === 'wake' ? env(ct, 0.9, 0.03, 0.55) : 0;
  M.shk = cue === 'wake' && !R ? Math.sin(ct * 30) * env(ct - 0.2, 0.55, 0.05, 0.3) : 0;
  if (I.def) I.defT += c.dt;
  let goal = I.def ? (I.defT < 6 ? 1 : 0.55) : 0;
  goal *= 1 - clamp(a._slump * 2, 0, 1);
  if (a._topple > 0.05) goal = 0;
  M.dfw += (goal - M.dfw) * (1 - Math.exp(-c.dt / 0.35));
  if (M.dfw < 1e-4) M.dfw = 0;
  M.dz = clamp(a._doze ?? 0, 0, 1);
  M.snore = M.dz ? M.dz * Math.sin(c.t * Math.PI + c.ph) : 0;
  return M;
}

/** Whole-body layer for the new cues (post-multiplied onto PieceActor's body pose): the no-no twist,
 *  flinches, the morning stretch, the startle, the sulk and the "me! me!" bounce. */
function bodyMoods(a, c, I, A, M) {
  const b = a.bones.body;
  if (!b) return;
  const ct = I.ct;
  const hop = M.hint ? bump(ct - 0.12, 0.34) + bump(ct - 0.56, 0.34) : 0;
  const jolt = M.wake ? bump(ct, 0.3) : 0;
  const rx = M.dfw * 0.1 - M.thr * 0.08 - M.chk * 0.07 - M.gs * 0.06 - M.sel * 0.03 + M.dsl * 0.03 - jolt * 0.06;
  const ry = M.no * 0.17;
  const rz = M.no * 0.05 + M.shk * 0.05;
  if (rx || ry || rz) bodyRot(a, rx * A, ry * A, rz * A);
  const sy = 1 + (M.gs * 0.06 + jolt * 0.07 + M.sel * 0.03 - M.thr * 0.05 - M.dfw * 0.04 + hop * 0.03 + M.chk * 0.03) * A;
  if (sy !== 1) {
    const sxz = 1 / Math.sqrt(sy);
    bodyScale(a, sxz, sy, sxz);
  }
  if (hop) b.position.y += hop * 0.035 * A;
}

/** Personality beats: every gap0..gap1 seconds pick one of durs.length gestures (never the same twice
 *  in a row) while the piece is calm. Sets I.beat (index or -1), I.bt (time in beat), I.side (±1). */
function beats(a, c, I, durs, gap0, gap1) {
  if (I.beat >= 0) {
    I.bt += c.dt;
    if (I.bt >= durs[I.beat] || c.launched) I.beat = -1;
    return;
  }
  I.nb -= c.dt;
  if (I.nb > 0) return;
  I.nb = gap0 + a.rng() * (gap1 - gap0);
  if (c.hopping || c.tumbling || a.dragging || I.cue || a._lift > 0.02 || a._slump > 0.2 || a._topple > 0.05 || (a._doze ?? 0) > 0.2 || I.def) return;
  let b = (a.rng() * durs.length) | 0;
  if (b === I.lastBeat) b = (b + 1) % durs.length;
  I.beat = I.lastBeat = b;
  I.bt = 0;
  I.side = a.rng() < 0.5 ? -1 : 1;
}

/** Cue timeline helper: seconds into cue `name`, or -1 when that cue isn't playing. */
const cueT = (I, name) => (I.cue === name ? I.ct : -1);

/** Lagging upright part (hive, toque, crown, cap, knot, tail, corndog): the base accelerates, the top
 *  is left behind. Kick the rx/rz springs with this frame's motion. */
function kickUpright(I, sx, sz, k) {
  if (sx) sx.v -= k * I.lz;
  if (sz) sz.v += k * I.lx;
}

/** Extra rotation on top of PieceActor's body pose (never _pose('body'): that would wipe it). */
function bodyRot(a, rx, ry, rz) {
  const b = a.bones.body;
  if (b) b.quaternion.multiply(_q.setFromEuler(_e.set(rx, ry, rz)));
}

/** Optional FX hook: the world can set actor.onIdleFx = (name, socket) => … to spawn a puff at a socket
 *  when a gesture "fires" ('squirt' at top: rook squeezes; 'sizzle' at hand_R: bishop chops;
 *  'kiss' at mouth: queen captures; 'bonk' at hand_R: king's scepter). No-op when unset. */
function fx(a, name, socket) {
  if (a.onIdleFx) a.onIdleFx(name, socket);
}

/** True on the one frame a timeline crosses time `at`. */
const at = (t, when, dt) => t >= when && t - dt < when;

/** Extra scale on top of PieceActor's body squash (multiplied, so the actor's pose survives). */
function bodyScale(a, sx, sy, sz) {
  const b = a.bones.body;
  if (b) b.scale.set(b.scale.x * sx, b.scale.y * sy, b.scale.z * sz);
}

/** Body roll / pitch as posed this frame (rest is identity, angles are small). */
const bodyRoll = (a) => 2 * (a.bones.body?.quaternion.z ?? 0) + a.object.rotation.z;
const bodyPitch = (a) => 2 * (a.bones.body?.quaternion.x ?? 0) + a.object.rotation.x;

// ================================================================== PAWN (Pig in a Blanket)
// bones: knot (topknot), leg_L, leg_R (little shoes under the blanket)
// idle: breath + a springy topknot. beats: march in place, impatient toe tap, topknot twirl,
//   happy wiggle. hop: bicycle feet in the air, topknot stretch/boing on takeoff/landing.
// selected: feet dangle and paddle. capture: stomp-stomp + twirl. poke: feet tuck + big boing.
const P_BEATS = [2.4, 1.2, 1.0, 1.3];
function pawn(a, c, I, A, R, dt, M) {
  const S = (I.s ??= { kx: sp(), kz: sp(), ks: sp(), lL: sp(), lR: sp(), yL: sp(), yR: sp(), mp: 0, march: 0 });
  beats(a, c, I, P_BEATS, 7, 17);
  const t = c.t;
  const sel = clamp(a._lift / 0.1, 0, 1);
  const cap = cueT(I, 'capture');
  const cheer = cueT(I, 'cheer');
  const poke = I.cue === 'poke' || I.cue === 'spin' ? I.ct : -1;

  // marching: a phase that runs at a mood-dependent rate (no jumps when the rate changes)
  let marchGoal = 0;
  let rate = 11;
  let amp = 0.42;
  if (I.beat === 0) marchGoal = env(I.bt, 2.4, 0.2, 0.3);
  if (c.air > 0 || a.dragging) { marchGoal = 1; rate = R ? 12 : 22; amp = 0.5; }
  else if (sel > 0.1) { marchGoal = sel * 0.7; rate = 7; amp = 0.35; }
  if (cheer >= 0 || (cap >= 0 && cap < 0.9)) { marchGoal = 1; rate = R ? 12 : 17; }
  if (M.hint || M.sel) { marchGoal = Math.max(marchGoal, M.hint, M.sel * 0.8); rate = R ? 10 : 16; } // me! me! / eager paddle
  if (M.dz) marchGoal *= 1 - M.dz;
  S.march += (marchGoal - S.march) * (1 - Math.exp(-dt * 8));
  S.mp += dt * rate;
  const step = Math.sin(S.mp + c.ph) * amp * S.march;
  let lL = Math.max(0, step);
  let lR = Math.max(0, -step);
  // toe tap (right foot kicks forward 3x)
  if (I.beat === 1) lR -= (R ? 0.5 * bump(I.bt, 1.2) : Math.abs(Math.sin(I.bt * Math.PI * 2.5))) * 0.32 * env(I.bt, 1.2, 0.05, 0.2);
  // poke / spin: both feet tuck back
  if (poke >= 0) { const k = env(poke, 0.7, 0.04, 0.3) * 0.6; lL += k; lR += k; }
  // gulp (threatened) and the startle (wake): both feet tuck; no-no: a little stamp
  const tuck = M.thr * 0.4 + M.wake * 0.5 + M.chk * 0.4;
  lL += tuck + Math.max(0, M.no) * 0.25;
  lR += tuck + Math.max(0, -M.no) * 0.25;
  const ll = spring(S.lL, lL, 9, 0.55, dt);
  const lr = spring(S.lR, lR, 9, 0.55, dt);
  a._pose('leg_L', ll * A, 0, 0, 1, 1, 1, 0, Math.max(0, ll) * 0.02, 0);
  a._pose('leg_R', lr * A, 0, 0, 1, 1, 1, 0, Math.max(0, lr) * 0.02, 0);

  // topknot: lagging spring + scale boing
  if (c.launched) S.ks.v += 3;
  if (c.landed) { S.ks.v -= 5; S.kz.v += (c.ph % 2 > 1 ? 2 : -2); }
  if (c.cue === 'poke' || c.cue === 'spin' || c.cue === 'promote') S.ks.v += 6;
  if (c.cue === 'capture') S.ks.v -= 4;
  if (c.cue === 'select' || c.cue === 'wake') { S.ks.v += 6; S.kz.v += c.ph % 2 > 1 ? 3 : -3; }
  if (c.cue === 'threatened') S.ks.v -= 4;
  if (c.cue === 'deselect') S.kz.v += 2.5;
  if (I.cue === 'gameStart' && at(I.ct, 0.5, c.dt)) S.ks.v += 4;
  kickUpright(I, S.kx, S.kz, 2.2);
  const flop = c.ph % 2 > 1 ? 1 : -1;
  let kzT = Math.sin(t * 2.3 + c.ph) * 0.07 - a.tremble * 0.2 - M.no * 0.4 + M.dz * 0.3 * flop + M.dfw * 0.15 * flop;
  if (I.beat === 3) kzT += Math.sin(I.bt * TAU * (R ? 1.2 : 2.4)) * 0.35 * env(I.bt, 1.3, 0.15, 0.3);
  const kx = spring(S.kx, Math.sin(t * 3.1 + c.ph) * 0.05 + a._slump * 0.35 + M.dfw * 0.4 + M.dz * 0.4, 2.6, 0.16, dt, 0.6);
  const kz = spring(S.kz, kzT, 2.6, 0.16, dt, 0.6);
  const ks = clamp(spring(S.ks, M.snore * 0.1 - M.dfw * 0.1, 4, 0.12, dt, 0.45), -0.35, 0.45);
  let ky = 0;
  if (I.beat === 2) ky = twirl(I.bt - 0.1, 0.8);
  if (cap >= 0) ky = twirl(cap - 0.35, 0.7);
  if (cheer >= 0) ky = twirl(cheer - 0.9, 0.7);
  if (I.cue === 'spin') ky = -twirl(I.ct - 0.15, 0.8);
  if (I.cue === 'hint') ky = twirl(I.ct - 0.9, 0.6);
  a._pose('knot', kx * A, ky, kz * A, 1 - ks * 0.4 * A, 1 + ks * A, 1 - ks * 0.4 * A);
}

// ================================================================== KING (Ruler of the Grill)
// bones: arm_L, arm_R (olive scepter), brow, crown (onion ring), stache
// idle: slow regal arm sway, a springy crown. beats: stache twitch, scepter flourish, harrumph
//   (brow down, stache bristle, arms puff out), crown bounce. hop: arms float up, crown lags and jiggles.
// check: worried brow + arms in. mated: arms flail. capture: scepter bonk + stache twirl + crown pop.
// castle: arms tucked through the squeeze, then "ta-da". cheer: both arms up waving. spin: arms out.
const K_BEATS = [1.0, 1.6, 1.5, 0.9];
function king(a, c, I, A, R, dt, M) {
  const S = (I.s ??= { cx: sp(), cz: sp(), cs: sp(), aL: sp(), aR: sp(), aRx: sp(), aLx: sp(), st: sp(), br: sp(), sy: sp() });
  beats(a, c, I, K_BEATS, 5, 12);
  const t = c.t;
  const ph = c.ph;
  const cap = cueT(I, 'capture');
  const castle = cueT(I, 'castle');
  const cheer = cueT(I, 'cheer');
  const promo = cueT(I, 'promote');
  const poke = cueT(I, 'poke');
  const spin = cueT(I, 'spin');
  const top = a._topple;
  const worry = clamp(a.shake * 1.5, 0, 1);
  const chk = M.chk;

  // arms (rz: arm_L + is out, arm_R - is out; rx - swings forward/up)
  let out = c.air * 0.28 + Math.sin(t * 1.1 + ph) * 0.04 - a._slump * 0.12 - worry * 0.08;
  let rOut = c.air * 0.28 + Math.sin(t * 0.9 + ph) * 0.05 + 0.04 - a._slump * 0.12 - worry * 0.08;
  let rx = Math.sin(t * 0.7 + ph) * 0.04;
  let lx = 0;
  if (I.beat === 1) { const e = env(I.bt, 1.6, 0.3, 0.5); rx -= 0.9 * e; rOut += 0.2 * e; }
  if (I.beat === 2) { const e = env(I.bt, 1.5, 0.12, 0.5); out += 0.22 * e; rOut += 0.22 * e; }
  if (cap >= 0) {
    // wind the scepter up and out (0..0.2), BONK it forward (0.2..0.5), then a satisfied little raise
    if (cap < 0.2) { rx -= 0.9; rOut += 0.5; }
    else if (cap < 0.45) { rx += 0.3; rOut -= 0.1; if (at(cap, 0.28, c.dt)) fx(a, 'bonk', 'hand_R'); }
    else rx -= 0.45 * env(cap - 0.5, 1.2, 0.2, 0.5);
    out += 0.15 * env(cap, 1.6);
  }
  if (castle >= 0) {
    const tuck = env(castle, 0.8, 0.1, 0.15);
    const tada = env(castle - 0.8, 0.8, 0.1, 0.4);
    out += -0.18 * tuck + 0.55 * tada;
    rOut += -0.18 * tuck + 0.55 * tada;
  }
  if (cheer >= 0 || promo >= 0) {
    const u = cheer >= 0 ? cheer : promo;
    const e = env(u, cheer >= 0 ? 2.6 : 1.6, 0.25, 0.5);
    const wave = R ? 0 : Math.sin(u * 9) * 0.25;
    out += (1.6 + wave) * e;
    rOut += (1.6 - wave) * e;
  }
  if (poke >= 0) { const e = env(poke, 1.0, 0.05, 0.5); out += 0.3 * e; rOut += 0.3 * e; }
  if (spin >= 0) { const e = env(spin, 1.0, 0.12, 0.4); out += 0.9 * e; rOut += 0.9 * e; }
  if (top > 0.01) {
    const fl = R ? 0 : Math.sin(t * 13 + ph) * 0.35;
    out += top * (1.5 + fl);
    rOut += top * (1.5 - fl);
  }
  if (a.dragging) { out += 0.2; rOut += 0.2; }
  // new cues: YIKES arms up (check), eager (select), shrug (deselect), flinch (threatened), morning
  // stretch (gameStart), startle (wake), sulk (defeat, unless toppled), dozing arms hang
  {
    const yikes = chk * (1.35 + (R ? 0 : Math.sin(t * 22) * 0.08));
    const k = yikes + M.sel * 0.18 + M.dsl * 0.22 - M.thr * 0.15 + M.gs * 1.25 + M.wake * 0.55 - M.dfw * 0.15 - M.dz * 0.12;
    out += k;
    rOut += k;
    // hint: "me!" scepter wave; illegal: wag the scepter like a finger
    rx -= M.hint * 0.75 + M.nev * 0.6;
    rOut += M.hint * 0.25;
  }
  const aL = spring(S.aL, out, 3.2, 0.32, dt);
  const aR = spring(S.aR, rOut, 3.2, 0.32, dt);
  const aRx = spring(S.aRx, rx, cap >= 0 ? 5.5 : 3, cap >= 0 ? 0.3 : 0.4, dt);
  const aLx = spring(S.aLx, lx, 3, 0.4, dt);
  a._pose('arm_L', aLx * A, 0, aL * A);
  let wry = I.beat === 1 && !R ? Math.sin((I.bt - 0.45) * 14) * 0.25 * bump(I.bt - 0.45, 0.8) : 0;
  wry += M.wave * 0.3 * M.hint + M.no * 0.35;
  a._pose('arm_R', aRx * A, wry * A, -aR * A);

  // crown: lagging spring with jelly squash
  if (c.landed) { S.cs.v -= 3.5; S.cx.v += 1.2; }
  if (c.launched) S.cs.v += 2;
  if (c.cue === 'capture') { S.cs.v += 5; S.cz.v += 2; }
  if (c.cue === 'poke' || c.cue === 'promote') { S.cs.v += 3; S.cz.v -= 1.5; }
  if (I.beat === 3 && I.bt < c.dt * 1.5) { S.cs.v += 3.5; S.cz.v += 1.5 * I.side; }
  if (c.cue === 'check') { S.cs.v += 6; S.cz.v += ph % 2 > 1 ? 3 : -3; }
  if (c.cue === 'wake') { S.cs.v += 5; S.cx.v -= 2; }
  if (c.cue === 'select') S.cs.v += 2.5;
  if (I.cue === 'gameStart' && at(I.ct, 0.55, c.dt)) S.cs.v += 3;
  kickUpright(I, S.cx, S.cz, 1.6);
  const askew = M.dfw + M.dz * 0.7; // the crown slips when he sulks or nods off
  const cx = spring(S.cx, -c.squash * 0.1 + a._slump * 0.1 + askew * 0.12, 2.6, 0.14, dt, 0.35);
  const cz = spring(S.cz, Math.sin(t * 1.3 + ph) * 0.03 + a._slump * 0.18 + worry * Math.sin(t * 7) * 0.04 + askew * 0.16 - M.no * 0.15, 2.6, 0.14, dt, 0.35);
  const cs = clamp(spring(S.cs, M.snore * 0.06, 3.4, 0.16, dt, 0.35), -0.3, 0.35);
  const cy = spin >= 0 ? -I.wy * 0.02 : 0;
  const pop = I.cue === 'check' ? 0.07 * bump(I.ct, 0.45) : 0; // the crown jumps off his head
  a._pose('crown', cx * A, cy, cz * A, 1 - cs * 0.3 * A, 1 + cs * A, 1 - cs * 0.3 * A, 0, (Math.max(0, cs) * 0.03 + pop) * A, 0);

  // stache: twitch (beat 0), bristle (harrumph, poke), twirl-wiggle on capture
  let twitch = 0;
  if (I.beat === 0 && !R) twitch = Math.sin(I.bt * Math.PI * 7) * 0.13 * (1 - I.bt);
  if (cap >= 0 && !R) twitch += Math.sin(cap * 22) * 0.16 * env(cap - 0.4, 0.9, 0.05, 0.4);
  let bristle = 0;
  if (I.beat === 2) bristle = env(I.bt, 1.5, 0.1, 0.4);
  if (poke >= 0) bristle = env(poke, 1.1, 0.04, 0.4);
  bristle = Math.max(bristle, chk * 1.3, M.wake, M.thr * 0.6, M.nev * 0.7) - M.dfw * 0.4;
  if (M.snore) bristle += M.snore * 0.5; // the stache flutters with every snore
  twitch += M.no * 0.12;
  const st = spring(S.st, bristle, 5, 0.3, dt);
  a._pose('stache', 0, 0, twitch, 1 + st * 0.14 * A, 1 + st * 0.1 * A, 1);

  // brow: py + up, - down (stern). small values: the brow sits right on the face
  let br = c.air * 0.006 + worry * 0.008 + (a._lift > 0.02 ? 0.004 : 0);
  if (I.beat === 0) br += 0.004 * bump(I.bt, 1);
  if (I.beat === 2 || poke >= 0) br -= 0.007;
  if (cap >= 0 && cap < 0.45) br -= 0.008;
  if (top > 0.01) br += 0.01 * top;
  br += chk * 0.013 + M.wake * 0.012 + M.sel * 0.005 - M.nev * 0.007 - M.dfw * 0.007 - M.dz * 0.006;
  const b = spring(S.br, br, 4, 0.4, dt);
  a._pose('brow', 0, 0, worry * Math.sin(t * 3) * 0.03 * A, 1, 1, 1, 0, b * A, 0);
}

// ================================================================== QUEEN (Queen Chicago Dog)
// bones: arm_L, arm_R (hands on hips), earring_L, earring_R, hive (beehive + garnish crown)
// idle: slow sassy hive sway with jelly lag, earrings hang as real pendulums (they swing on every
//   hop, drag, turn and hip move). beats: hip-cock (body roll, hive and arms counter), hive toss,
//   elbow pop, head toss. hop: elbows flare, hive stretches then jelly-jiggles on landing.
// capture: hive spins 20° and snaps back with a big wobble. promote: ta-da. poke: offended hive whip
//   and hip-cock away. cheer: one arm up, waving. spin: hive lags the pirouette.
const Q_BEATS = [2.0, 1.1, 1.1, 0.9];
function queen(a, c, I, A, R, dt, M) {
  const S = (I.s ??= {
    hx: sp(), hz: sp(), hy: sp(), hs: sp(), eLx: sp(), eLz: sp(), eRx: sp(), eRz: sp(), el: sp(), hip: sp(), up: sp(),
  });
  beats(a, c, I, Q_BEATS, 5, 11);
  const t = c.t;
  const ph = c.ph;
  const cap = cueT(I, 'capture');
  const cheer = cueT(I, 'cheer');
  const promo = cueT(I, 'promote');
  const poke = cueT(I, 'poke');
  const spin = cueT(I, 'spin');

  // hip-cock (an extra body roll from the pedestal)
  let hipT = 0;
  if (I.beat === 0) hipT = env(I.bt, 2.0, 0.3, 0.5) * 0.06 * I.side;
  if (poke >= 0) hipT = env(poke, 1.3, 0.1, 0.5) * 0.05 * (ph % 2 > 1 ? 1 : -1);
  if (cheer >= 0) hipT = env(cheer, 2.6, 0.3, 0.5) * 0.035;
  if (M.dsl) hipT = M.dsl * 0.05 * (ph % 2 > 1 ? -1 : 1); // "whatever" hip-cock on a cancel
  const hip = spring(S.hip, hipT, 2.2, 0.35, dt) * A;
  if (hip) bodyRot(a, 0, -hip * 0.6, hip);

  // hive: jelly spring (rotation + volume-keeping squash)
  if (c.launched) S.hs.v += 2.2;
  if (c.landed) { S.hs.v -= 3.6; S.hx.v += 1.4; S.hz.v += (ph % 2 > 1 ? 1.6 : -1.6); }
  if (c.cue === 'capture') { S.hy.v += 4.5; S.hz.v += 2.5; S.hs.v += 3; }
  if (I.cue === 'capture' && at(I.ct, 0.35, c.dt)) fx(a, 'kiss', 'mouth');
  if (c.cue === 'poke') { S.hy.v += (ph % 2 > 1 ? -5 : 5); S.hs.v += 2; }
  if (c.cue === 'promote') S.hs.v += 4;
  if (c.cue === 'spin' || c.cue === 'cheer' || c.cue === 'castle') S.hz.v += 2;
  if (I.beat === 1 && I.bt < c.dt * 1.5) { S.hy.v += 3.5 * I.side; S.hz.v -= 1.2 * I.side; }
  if (I.beat === 3 && I.bt < c.dt * 1.5) { S.hx.v -= 1.8; S.hs.v += 1.2; }
  if (c.cue === 'select') { S.hs.v += 3; S.hx.v -= 1; }
  if (c.cue === 'wake') { S.hs.v += 4; S.hz.v += ph % 2 > 1 ? 2.5 : -2.5; }
  if (c.cue === 'threatened') { S.hs.v -= 3; S.hx.v -= 1.2; }
  if (c.cue === 'check') { S.hs.v += 4; S.hz.v += 2; }
  if (I.cue === 'gameStart' && at(I.ct, 0.6, c.dt)) S.hs.v += 2.5;
  kickUpright(I, S.hx, S.hz, 2.2);
  S.hy.v -= I.dw * 0.5;
  let hyT = -M.no * 0.25; // the hive lags the no-no
  if (cap >= 0 && cap < 0.25) hyT = 0.35;
  const wilt = M.dfw + M.dz * 0.65;
  const hx = spring(S.hx, Math.sin(t * 0.53 + ph * 1.3) * 0.025 + a._slump * 0.12 + wilt * 0.17, 2.0, 0.12, dt, 0.3);
  const hz = spring(S.hz, Math.sin(t * 0.71 + ph) * 0.04 - hip * 1.4 + M.dfw * 0.06 * (ph % 2 > 1 ? 1 : -1), 2.0, 0.12, dt, 0.3);
  const hy = spring(S.hy, hyT, 2.4, 0.18, dt, 0.7);
  const hs = clamp(spring(S.hs, M.snore * 0.05 - M.dfw * 0.08, 3.2, 0.14, dt, 0.3), -0.25, 0.3);
  a._pose('hive', clamp(hx, -0.3, 0.3) * A, clamp(hy, -0.7, 0.7) * A, clamp(hz, -0.3, 0.3) * A,
    1 - hs * 0.45 * A, 1 + hs * A, 1 - hs * 0.45 * A);

  // arms: elbows flare on hops/beats; counter-roll the hip so the hands stay on the hips
  let el = c.air * 0.2 + Math.sin(t * 2.2 + ph) * 0.012;
  if (I.beat === 2) el += 0.28 * env(I.bt, 1.1, 0.08, 0.5);
  if (cap >= 0) el += 0.14 * env(cap, 1.4);
  if (promo >= 0) el += 0.28 * env(promo - 0.25, 1.3, 0.1, 0.5);
  if (spin >= 0) el += 0.3 * env(spin, 1.0, 0.1, 0.4);
  if (a.dragging) el += 0.12;
  el -= a._slump * 0.05;
  el += M.sel * 0.18 + M.gs * 0.38 + M.wake * 0.25 + M.chk * 0.3 - M.thr * 0.1 - M.dfw * 0.08 - M.dz * 0.06;
  const e = spring(S.el, el, 3.0, 0.3, dt);
  let upT = M.hint; // "me!": the royal wave
  if (cheer >= 0) upT = env(cheer, 2.6, 0.3, 0.5);
  const up = spring(S.up, upT, 2.6, 0.4, dt);
  // the royal wave: arm_R up to "ta-da" height, the hand waggles
  const wave = R ? 0 : (M.hint ? M.wave : Math.sin(t * 9)) * up;
  a._pose('arm_L', 0, 0, (e - hip * 0.8) * A);
  a._pose('arm_R', 0, wave * 0.3 * A, (-e - hip * 0.8 - up * (2.4 + wave * 0.15)) * A);

  // earrings: pendulums that try to hang straight down (lagging the body), plus motion kicks
  const roll = bodyRoll(a) + hip;
  const pitch = bodyPitch(a);
  const cf = clamp(I.wy * I.wy * 0.004, 0, 0.6); // centrifugal flare on spins
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1;
    const sx = i === 0 ? S.eLx : S.eRx;
    const sz = i === 0 ? S.eLz : S.eRz;
    sx.v += 3 * I.lz - side * 0.6 * I.dw;
    sz.v -= 3 * I.lx;
    if (c.landed) sx.v += 2.2 * (i === 0 ? 1 : 0.8);
    if (c.cue === 'poke' || c.cue === 'capture') sz.v += 3 * side;
    const lagX = side * 0.004 * (i === 0 ? 1 : 1.3);
    const ex = spring(sx, -pitch + Math.sin(t * 1.7 + ph + i) * 0.03, 1.5 + i * 0.12, 0.08, dt, 0.6);
    const ez = spring(sz, -roll * 1.1 + side * cf + lagX, 1.5 + i * 0.12, 0.08, dt, 0.6);
    a._pose(i === 0 ? 'earring_L' : 'earring_R', clamp(ex, -0.6, 0.6) * A, 0, clamp(ez, -0.6, 0.6) * A);
  }
}

// ================================================================== BISHOP (the chef)
// bones: arm_L, arm_R (spatula), brow, hat (toque)
// idle: slow arm swing, a toque that bobbles behind the body. beats: spatula flip-flip, toque tip,
//   brow waggle, "voilà" (left hand presents). hop: brow up, arms lift, toque floats then pops on landing.
// capture: determined brow, two spatula chops "on the bias", then a toque salute. promote: toque pops
//   high, spatula raised. poke: toque jumps, brow up. cheer: spatula raised high and waved.
const B_BEATS = [1.2, 1.1, 1.0, 1.3];
function bishop(a, c, I, A, R, dt, M) {
  const S = (I.s ??= { hx: sp(), hz: sp(), hp: sp(), hs: sp(), aRx: sp(), aRz: sp(), aL: sp(), aLx: sp(), br: sp() });
  beats(a, c, I, B_BEATS, 5, 12);
  const t = c.t;
  const ph = c.ph;
  const cap = cueT(I, 'capture');
  const cheer = cueT(I, 'cheer');
  const promo = cueT(I, 'promote');
  const poke = cueT(I, 'poke');
  const spin = cueT(I, 'spin');
  const castle = cueT(I, 'castle');

  // "on the bias": lean into the direction of travel while hopping or dragged
  if (c.hopping || a.dragging) bodyRot(a, clamp(I.fwd * 0.035, -0.12, 0.12) * A, 0, -clamp(I.lat * 0.035, -0.12, 0.12) * A);

  // spatula arm (arm_R): rx - swings the fist forward/up, rz - swings it out, ry flips the spatula
  let rx = Math.sin(t * 1.0 + ph) * 0.05;
  let rz = c.air * 0.25 + 0.02;
  let ry = 0;
  if (I.beat === 0) {
    // flip-flip: two quick upward flicks of the spatula with a wrist twist (slow single lift if reduced)
    if (R) rx -= 0.3 * env(I.bt, 1.2, 0.3, 0.4);
    else {
      const f = bump(I.bt - 0.1, 0.28) + bump(I.bt - 0.5, 0.28);
      rx -= 0.2 * env(I.bt, 1.2, 0.1, 0.3) + 0.5 * f;
      ry = 0.5 * f;
    }
  }
  if (cap >= 0) {
    // raise high and out, CHOP down across the body ("on the bias"), again, then rest
    if (cap < 0.16 || (cap >= 0.36 && cap < 0.5)) { rx -= 1.1; rz += 0.5; }
    else if (cap < 0.7) { rx += 0.3; rz -= 0.15; }
  }
  // brandish: fist up and out, blade up beside the toque
  if (promo >= 0) { const e = env(promo - 0.2, 1.3, 0.2, 0.4); rx -= 0.6 * e; rz += 0.6 * e; }
  if (cheer >= 0) {
    const e = env(cheer, 2.6, 0.3, 0.5);
    rx -= (0.6 + (R ? 0 : Math.sin(cheer * 10) * 0.25)) * e;
    rz += 0.6 * e;
  }
  if (spin >= 0) rz += 0.8 * env(spin, 1.0, 0.1, 0.4);
  if (castle >= 0) rx -= 0.6 * env(castle, 1.4, 0.2, 0.5);
  if (poke >= 0) rz += 0.3 * env(poke, 0.6, 0.03, 0.4);
  rz -= a._slump * 0.1;
  // hint: wave the spatula; illegal: wag it like a finger; gameStart: big stretch; threatened: clutch it;
  // wake: startle; defeat / doze: the spatula sags
  rx -= M.hint * 0.6 + M.nev * 0.55 + M.gs * 0.3 - (M.dfw + M.dz) * 0.1;
  rz += M.hint * (0.6 + M.wave * 0.28) + M.gs * 0.8 + M.wake * 0.4 - M.thr * 0.12 - (M.dfw + M.dz) * 0.12 + M.chk * 0.5;
  ry += M.no * 0.5;
  if (cap >= 0 && (at(cap, 0.18, c.dt) || at(cap, 0.52, c.dt))) fx(a, 'sizzle', 'hand_R');
  const fast = cap >= 0 && cap < 0.8;
  const aRx = spring(S.aRx, rx, fast ? 7 : 3, fast ? 0.32 : 0.4, dt);
  const aRz = spring(S.aRz, rz, 3, 0.4, dt);
  a._pose('arm_R', aRx * A, ry, -aRz * A);

  // left arm: swing, lift on hops, voilà
  let l = c.air * 0.25 + Math.sin(t * 1.2 + ph) * 0.05 - a._slump * 0.1;
  let lx = 0;
  if (I.beat === 3) { const e = env(I.bt, 1.3, 0.2, 0.4); l += 0.6 * e; lx -= 0.5 * e; }
  if (cap >= 0) { const e = env(cap - 0.8, 1.0, 0.2, 0.4); l += 0.6 * e; lx -= 0.4 * e; }
  if (cheer >= 0) l += 0.8 * env(cheer, 2.6, 0.3, 0.5);
  if (spin >= 0) l += 0.8 * env(spin, 1.0, 0.1, 0.4);
  if (promo >= 0) l += 0.5 * env(promo - 0.3, 1.2, 0.2, 0.4);
  l += M.sel * 0.18 + M.gs * 0.85 + M.wake * 0.45 + M.dsl * 0.3 + M.chk * 0.5 - M.thr * 0.1 - (M.dfw + M.dz) * 0.1;
  lx -= M.dsl * 0.3; // shrug: an open palm
  const aL = spring(S.aL, l, 3, 0.35, dt);
  const aLx = spring(S.aLx, lx, 3, 0.4, dt);
  a._pose('arm_L', aLx * A, 0, aL * A);

  // toque: bobbles behind the body, floats in the air, pops up on landing (py), squashes
  if (c.launched) S.hp.v -= 0.25;
  if (c.landed) { S.hp.v += 0.45; S.hs.v += 2.5; S.hx.v += 1.2; }
  if (c.cue === 'poke' || c.cue === 'spin') { S.hp.v += 0.6; S.hs.v -= 2; }
  if (c.cue === 'promote') S.hp.v += 0.8;
  if (c.cue === 'capture') S.hs.v += 1.5;
  if (I.beat === 1 && I.bt < c.dt * 1.5) S.hp.v += 0.25;
  if (c.cue === 'select') S.hp.v += 0.4;
  if (c.cue === 'wake' || c.cue === 'check') { S.hp.v += 0.7; S.hs.v -= 2; }
  if (c.cue === 'threatened') S.hs.v += 2.5;
  if (I.cue === 'gameStart' && at(I.ct, 0.6, c.dt)) S.hp.v += 0.4;
  kickUpright(I, S.hx, S.hz, 1.8);
  const wilt = M.dfw + M.dz * 0.8;
  let hzT = Math.sin(t * 1.4 + ph) * 0.03 + a._slump * 0.15 + wilt * 0.12 + M.dsl * 0.14 * (ph % 2 > 1 ? 1 : -1) - M.no * 0.12;
  let hxT = -c.squash * 0.06 + wilt * 0.2;
  if (I.beat === 1) hzT += 0.2 * I.side * env(I.bt, 1.1, 0.15, 0.4);
  if (cap >= 0) { const e = env(cap - 0.9, 0.9, 0.15, 0.35); hxT += 0.28 * e; hzT -= 0.12 * e; } // salute
  const hx = spring(S.hx, hxT, 2.5, 0.15, dt, 0.35);
  const hz = spring(S.hz, hzT, 2.5, 0.15, dt, 0.35);
  const hp = clamp(spring(S.hp, c.air * 0.02 + M.snore * 0.006, 3.2, 0.25, dt, 0.07), -0.02, 0.07);
  const hs = clamp(spring(S.hs, wilt * 0.1, 3.8, 0.14, dt, 0.25), -0.25, 0.25);
  a._pose('hat', hx * A, 0, hz * A, 1 + hs * 0.35 * A, 1 - hs * A, 1 + hs * 0.35 * A, 0, hp * A, 0);

  // brow: up on hops/selection/surprise, down (determined) before a chop
  let br = c.air * 0.008 + (a._lift > 0.02 ? 0.005 : 0) - a._slump * 0.004;
  if (I.beat === 2) br += 0.007 * Math.abs(Math.sin(I.bt * Math.PI * (R ? 1 : 2)));
  if (I.beat === 3) br += 0.005 * env(I.bt, 1.3);
  if (cap >= 0) br += cap < 0.75 ? -0.008 : 0.004 * env(cap - 0.8, 1.0);
  if (poke >= 0 || spin >= 0) br += 0.009 * env(poke >= 0 ? poke : spin, 1.0, 0.03, 0.4);
  br += M.sel * 0.006 + M.thr * 0.009 + M.wake * 0.011 + M.chk * 0.01 + M.hint * 0.005 - M.nev * 0.007 - M.dfw * 0.007 - M.dz * 0.006;
  const b = spring(S.br, br, 4.5, 0.4, dt);
  a._pose('brow', 0, 0, 0, 1, 1, 1, 0, b * A, 0);
}

// ================================================================== KNIGHT (the dachshund)
// bones: head, ear_L/ear_R (children of head), legs_F, legs_B, tail (spring with a ball)
// idle: tiny head drift, floppy ears that lag every head move (gravity-hung springs), a lazy wag.
//   beats: curious head tilt, sniff-sniff, wag burst, play bow, ear flick.
// hop: bounding gallop of legs_F/legs_B, ears fly up, tail streams; landing: ears slap with overshoot,
//   damped "boing" of the tail spring (scale), head nod.  selected: ears perk, faster wag.
// threatened / draw: ears back, tail tucked. capture: sniff-sniff-CHOMP + happy wag. promote: proud
//   chin-up. poke: yip (head back, ears up). spin: chasing his tail. cheer: play bow, mega wag.
const N_BEATS = [1.8, 1.1, 1.6, 1.9, 0.6];
function knight(a, c, I, A, R, dt, M) {
  const S = (I.s ??= {
    hx: sp(), hy: sp(), hz: sp(), eLx: sp(), eLz: sp(), eRx: sp(), eRz: sp(), tw: sp(), tx: sp(), ts: sp(), lF: sp(), lB: sp(),
    wp: 0, gp: 0, wag: sp(), wf: sp(),
  });
  beats(a, c, I, N_BEATS, 5, 11);
  const t = c.t;
  const ph = c.ph;
  const cap = cueT(I, 'capture');
  const cheer = cueT(I, 'cheer');
  const promo = cueT(I, 'promote');
  const poke = cueT(I, 'poke');
  const spin = cueT(I, 'spin');
  const sel = clamp(a._lift / 0.1, 0, 1);
  const worry = clamp(a.tremble * 1.6 + a._slump + M.dfw * 0.9 + M.thr, 0, 1);
  const dz = M.dz;
  // play bow: a beat, the victory cheer, and the classic dog stretch on gameStart
  let bow = I.beat === 3 ? env(I.bt, 1.9, 0.3, 0.5) : cheer >= 0 ? env(cheer, 2.6, 0.3, 0.5) : 0;
  bow = Math.max(bow, M.gs, M.hint * 0.6);

  // ---- head (rx + nods down, rz tilt, ry look)
  let hx = Math.sin(t * 0.9 + ph) * 0.02 + worry * 0.12 + bow * 0.18;
  let hz = Math.sin(t * 0.6 + ph * 1.3) * 0.03;
  let hy = Math.sin(t * 0.37 + ph) * 0.05;
  if (I.beat === 0) { const e = env(I.bt, 1.8, 0.22, 0.4); hz += 0.24 * I.side * e; hy += 0.12 * I.side * e; }
  if (I.beat === 1) hx += (0.14 + (R ? 0 : Math.sin(I.bt * 34) * 0.05)) * env(I.bt, 1.1, 0.15, 0.25);
  if (cap >= 0) {
    if (!R) hx += 0.3 * (bump(cap, 0.22) + bump(cap - 0.28, 0.22));
    hx += cap > 0.6 && cap < 0.72 ? -0.25 : cap >= 0.72 && cap < 0.85 ? 0.2 : 0; // CHOMP
  }
  if (promo >= 0) hx -= 0.2 * env(promo - 0.2, 1.3, 0.2, 0.4);
  if (poke >= 0) hx -= 0.28 * env(poke, 0.6, 0.03, 0.3);
  if (sel > 0) { hz += 0.12 * sel * Math.sin(ph); hx -= 0.05 * sel; }
  // new cues: no-no head shake, flinch back, eager tilt, disappointed dip, startle + dog shake-off,
  // chin down when dozing (with a slow snore bob)
  hy += M.no * 0.45;
  hx += -M.thr * 0.22 - M.sel * 0.08 + M.dsl * 0.12 - M.wake * 0.15 + dz * (0.42 + M.snore * 0.05) + M.dfw * 0.12;
  hz += M.sel * 0.14 + M.hint * 0.16 * (ph % 2 > 1 ? 1 : -1) + M.shk * 0.3;
  if (c.landed) S.hx.v += 2.5;
  const HX = spring(S.hx, hx, cap >= 0 ? 5 : 3, 0.3, dt);
  const HY = spring(S.hy, hy, 2.5, 0.4, dt);
  const HZ = spring(S.hz, hz, 2.8, 0.3, dt);
  a._pose('head', HX * A, HY * A, HZ * A);

  // ---- ears: hang under "gravity" (lag the head and body), fly up in the air, slap on landing
  const roll = bodyRoll(a) + HZ * A;
  const pitch = bodyPitch(a) + HX * A;
  const cf = clamp(I.wy * I.wy * 0.006, 0, 0.9);
  let perk = sel * 0.3 + (promo >= 0 ? 0.4 * env(promo, 1.4) : 0) + (poke >= 0 ? 0.5 * env(poke, 0.8, 0.03, 0.4) : 0);
  perk += c.air * 0.9 + M.sel * 0.6 + M.wake * 0.8 + M.hint * 0.4 + M.chk * 0.5;
  perk *= 1 - dz * 0.8;
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1;
    const sx = i === 0 ? S.eLx : S.eRx;
    const sz = i === 0 ? S.eLz : S.eRz;
    sx.v += 3.5 * I.lz - side * 0.8 * I.dw;
    sz.v -= 3.5 * I.lx;
    if (c.landed) sz.v -= side * 7;
    if (c.launched) sz.v += side * 3;
    if (I.beat === 4 && I.bt < c.dt * 1.5 && (side === I.side)) sz.v += side * 9;
    if (c.cue === 'wake' || c.cue === 'select') sz.v += side * 6;
    if (M.shk) sz.v += side * M.shk * 0.6; // ears flap with the shake-off
    const gx = -pitch * 0.8 + worry * 0.45 + dz * 0.25 + (i ? 0.02 : 0);
    const gz = -roll * 0.8 + side * (perk + cf - worry * 0.1);
    const ex = spring(sx, gx, 2.4 + i * 0.15, 0.13, dt, 0.9);
    let ez = spring(sz, gz, 2.4 + i * 0.15, 0.13, dt, 1.3);
    // the head is in the way when an ear swings inward: bounce off it
    if (ez * side < -0.14) { ez = sz.x = -0.14 * side; if (sz.v * side < 0) sz.v *= -0.35; }
    a._pose(i === 0 ? 'ear_L' : 'ear_R', ex * A, 0, ez * A);
  }

  // ---- tail: wag (rz) with a mood-driven rate and size, pitch (rx + up/happy, - tucked), boing (sy)
  let wagAmp = 0.12;
  let wagHz = 1.3;
  if (I.beat === 2 || bow > 0) { wagAmp = 0.38; wagHz = R ? 1.6 : 3.2; }
  if (sel > 0.1) { wagAmp = 0.28; wagHz = R ? 1.5 : 2.6; }
  if ((cap >= 0 && cap > 0.7) || promo >= 0 || (poke >= 0 && poke > 0.4)) { wagAmp = 0.4; wagHz = R ? 1.6 : 3.4; }
  if (spin >= 0 || (c.air > 0 && !R)) { wagAmp = 0.45; wagHz = R ? 1.6 : 4; }
  if (M.sel || M.hint || (M.gs && I.ct > 0.8)) { wagAmp = 0.42; wagHz = R ? 1.6 : 3.4; }
  if (worry > 0.3) { wagAmp = 0.04; wagHz = 1; }
  wagAmp *= 1 - dz;
  const wa = spring(S.wag, wagAmp, 1.5, 1, dt);
  const wf = spring(S.wf, wagHz, 1.5, 1, dt);
  S.wp = (S.wp + dt * TAU * wf) % TAU;
  if (c.landed) { S.ts.v -= 6; S.tx.v -= 2; }
  if (c.launched) S.ts.v += 3;
  if (c.cue === 'poke' || c.cue === 'promote' || c.cue === 'capture' || c.cue === 'wake' || c.cue === 'select') S.ts.v += 5;
  kickUpright(I, S.tx, S.tw, 2.5);
  const TW = spring(S.tw, Math.sin(S.wp + ph) * wa, 6, 0.35, dt, 0.6);
  const TX = spring(S.tx, -worry * 0.45 + bow * 0.25 + sel * 0.1 - c.air * 0.25 - dz * 0.35, 3, 0.25, dt, 0.6);
  const TS = clamp(spring(S.ts, 0, 3.6, 0.1, dt, 0.3), -0.3, 0.3);
  a._pose('tail', TX * A, 0, TW * A, 1 - TS * 0.25 * A, 1 + TS * A, 1 - TS * 0.25 * A);

  // ---- legs: bounding gallop in the air / while dragged, play bow, little shuffle
  let lf = 0;
  let lb = 0;
  if (c.air > 0 || a.dragging) {
    S.gp += dt * TAU * (R ? 2.2 : a.dragging ? 3 : 4.5);
    const g = Math.sin(S.gp) * 0.21 * (a.dragging ? 1 : Math.max(0.4, c.air));
    lf = g - 0.12 * c.air;
    lb = -g + 0.12 * c.air;
  } else S.gp = 0;
  lf -= bow * 0.45 + dz * 0.5; // dozing: front paws out, chin down toward them
  lb += bow * 0.08 + dz * 0.22;
  if (c.landed) { S.lF.v += 3; S.lB.v -= 3; }
  const LF = spring(S.lF, lf, 7, 0.45, dt);
  const LB = spring(S.lB, lb, 7, 0.45, dt);
  a._pose('legs_F', LF * A, 0, 0);
  a._pose('legs_B', LB * A, 0, 0);
}

// ================================================================== ROOK (the squeeze bottle)
// bones: arm_L, arm_R, cap (crenellated cap), nozzle (child of cap)
// idle: slow arm swing, a tiny nozzle wiggle, a cap that wobbles after every move.
//   beats: squeeze-and-squirt (arms in, bottle squeezes, nozzle stretches), nozzle sniff, cap twist
//   (unscrew check), flex. hop: arms lift; landing: cap wobble + squash, nozzle wiggle.
// capture: the cap pops off, spins a full turn and lands back with a squash. castle: squeezes in
//   sideways (narrow, tall) to slip past the king. poke: squirt flinch. cheer: arm pumps + cap hops.
const R_BEATS = [1.3, 1.0, 1.2, 1.4];
function rook(a, c, I, A, R, dt, M) {
  const S = (I.s ??= {
    cx: sp(), cz: sp(), cy: sp(), cp: sp(), cs: sp(), nx: sp(), nz: sp(), ns: sp(), aL: sp(), aR: sp(), sq: sp(), nar: sp(),
  });
  beats(a, c, I, R_BEATS, 5, 12);
  const t = c.t;
  const ph = c.ph;
  const cap = cueT(I, 'capture');
  const castle = cueT(I, 'castle');
  const cheer = cueT(I, 'cheer');
  const promo = cueT(I, 'promote');
  const poke = cueT(I, 'poke');
  const spin = cueT(I, 'spin');

  // body squeeze (beat 0) and castle squeeze-past (narrow + tall), multiplied onto the actor's squash
  let sqT = I.beat === 0 ? (I.bt > 0.15 && I.bt < 0.6 ? 1 : 0) : 0;
  sqT = Math.max(sqT, M.thr) + M.snore * 0.5; // gulp = a nervous squeeze; snores squeeze in and out
  const sq = spring(S.sq, sqT, 4, 0.35, dt);
  const nar = spring(S.nar, castle >= 0 ? env(castle, 1.0, 0.15, 0.3) : 0, 3, 0.4, dt);
  if (sq > 0.001 || sq < -0.001 || nar > 0.001) {
    const n = nar * A;
    const q = sq * A;
    bodyScale(a, 1 - q * 0.04 - n * 0.12, 1 + q * 0.03 + n * 0.08, 1 + q * 0.015 - n * 0.06);
  }

  // arms (rz: arm_L + out, arm_R - out)
  let l = c.air * 0.35 + Math.sin(t * 1.0 + ph) * 0.05 - a._slump * 0.12;
  let r = c.air * 0.35 + Math.sin(t * 1.15 + ph) * 0.05 - a._slump * 0.12;
  l -= sq * 0.2;
  r -= sq * 0.2;
  l -= nar * 0.25;
  r -= nar * 0.25;
  if (I.beat === 3) { const e = env(I.bt, 1.4, 0.2, 0.4); const pump = R ? 0 : Math.sin(I.bt * 12) * 0.1; l += (0.75 + pump) * e; r += (0.75 + pump) * e; }
  if (cap >= 0) { const e = env(cap, 1.4, 0.1, 0.4); l += 0.6 * e; r += 0.6 * e; }
  if (promo >= 0) { const e = env(promo - 0.2, 1.3, 0.15, 0.4); l += 0.9 * e; r += 0.9 * e; }
  if (cheer >= 0) {
    const e = env(cheer, 2.6, 0.2, 0.4);
    const pump = Math.sin(cheer * (R ? 4 : 9));
    l += (1.0 + 0.45 * pump) * e;
    r += (1.0 - 0.45 * pump) * e;
  }
  if (poke >= 0) { const e = env(poke, 0.7, 0.03, 0.4); l += 0.35 * e; r += 0.35 * e; }
  if (spin >= 0) { const e = env(spin, 1.0, 0.1, 0.4); l += 0.8 * e; r += 0.8 * e; }
  if (castle >= 0) { const e = env(castle - 1.0, 0.6, 0.1, 0.3); l += 0.4 * e; r += 0.4 * e; }
  {
    const k = M.sel * 0.22 + M.dsl * 0.3 + M.gs * 0.95 + M.wake * 0.5 + M.chk * 0.6 - (M.dfw + M.dz) * 0.13;
    const wv = M.hint * (0.8 + 0.45 * M.wave);
    l += k + wv;
    r += k + M.hint * 0.8 - (wv - M.hint * 0.8);
  }
  const aL = spring(S.aL, l, 3, 0.35, dt);
  const aR = spring(S.aR, r, 3, 0.35, dt);
  a._pose('arm_L', 0, 0, aL * A);
  a._pose('arm_R', 0, 0, -aR * A);

  // cap: lagging wobble, pop-off on capture, twist beat, squash on landing
  if (c.landed) { S.cx.v += 1.6; S.cz.v += (ph % 2 > 1 ? 1.4 : -1.4); S.cs.v -= 2.5; }
  if (c.cue === 'poke') S.cp.v += 0.35;
  if (c.cue === 'promote' || c.cue === 'cheer' || c.cue === 'wake' || c.cue === 'check') S.cp.v += 0.45;
  if (c.cue === 'select') { S.cp.v += 0.25; S.cs.v -= 2; }
  kickUpright(I, S.cx, S.cz, 1.8);
  S.cy.v -= I.dw * 0.4;
  let pop = 0;
  let spinY = 0;
  if (cap >= 0) {
    const u = (cap - 0.05) / 0.6;
    if (u > 0 && u < 1) pop = 0.22 * 4 * u * (1 - u);
    spinY = twirl(cap - 0.05, 0.6);
    if (cap >= 0.65 && cap < 0.65 + c.dt * 1.5) { S.cs.v -= 4; S.cx.v += 1.5; }
  }
  let cyT = 0;
  if (I.beat === 2) cyT = 0.5 * I.side * env(I.bt, 1.2, 0.25, 0.35);
  cyT += M.no * 0.3;
  const tilt = M.dfw + M.dz * 0.7;
  const cx = spring(S.cx, -c.squash * 0.06 + a._slump * 0.1 + tilt * 0.12, 2.8, 0.18, dt, 0.3);
  const cz = spring(S.cz, a._slump * 0.12 + tilt * 0.1 * (ph % 2 > 1 ? 1 : -1), 2.8, 0.18, dt, 0.3);
  const cy = spring(S.cy, cyT, 3, 0.25, dt, 0.8);
  const cp = clamp(spring(S.cp, I.beat === 2 ? 0.008 * env(I.bt, 1.2) : 0, 3.5, 0.3, dt, 0.05), -0.02, 0.05);
  const cs = clamp(spring(S.cs, 0, 3.8, 0.15, dt, 0.25), -0.25, 0.25);
  a._pose('cap', cx * A, cy * A + spinY, cz * A, 1 - cs * 0.3 * A, 1 + cs * A, 1 - cs * 0.3 * A, 0, (cp + pop) * A, 0);

  // nozzle: tiny idle wiggle, sniff beat, stretch (sy) when squirting
  let nx = 0;
  let nz = R ? 0 : Math.sin(t * 2.1 + ph) * 0.04;
  if (I.beat === 1 && !R) { const e = env(I.bt, 1.0, 0.1, 0.2); nx += Math.sin(I.bt * 26) * 0.14 * e; nz += Math.sin(I.bt * 19) * 0.12 * e; }
  if (I.beat === 0 && at(I.bt, 0.55, c.dt)) { S.ns.v += 4; fx(a, 'squirt', 'top'); }
  if (c.cue === 'poke' || c.cue === 'capture') S.ns.v += 4.5;
  if (c.cue === 'capture') fx(a, 'squirt', 'top');
  if (c.landed && !R) { S.nx.v += 3; S.nz.v -= 2; }
  if (c.cue === 'select' || c.cue === 'wake' || c.cue === 'check') S.ns.v += 3.5;
  if (c.cue === 'threatened') S.ns.v -= 3;
  nx += (M.dfw + M.dz) * 0.4; // the nozzle droops
  nz += M.no * 0.3 + M.shk * 0.2;
  if (M.dz || M.dfw) nz *= 1 - Math.max(M.dz, M.dfw) * 0.8;
  const NX = spring(S.nx, nx, 5, 0.2, dt);
  const NZ = spring(S.nz, nz, 5, 0.2, dt);
  const NS = clamp(spring(S.ns, M.snore * 0.06, 5, 0.18, dt, 0.3), -0.15, 0.3);
  a._pose('nozzle', NX * A, 0, NZ * A, 1 - NS * 0.3 * A, 1 + NS * A, 1 - NS * 0.3 * A);
}

// ================================================================== CORN DOG (Corn Dog Mode)
// bones: body only. A pendulum sway from the stick base, post-multiplied onto the actor's body pose.
// It wobbles like a spring stuck in the board after moves and drags ("boing"), and does a rotisserie
// twirl around its stick on capture and spin.
function corndog(a, c, I, A, R, dt, M) {
  const S = (I.s ??= { bx: sp(), bz: sp() });
  const t = c.t;
  const ph = c.ph;
  if (c.landed) { S.bz.v += (ph % 2 > 1 ? 1.8 : -1.8); S.bx.v += 1.4; }
  if (c.cue === 'poke' || c.cue === 'promote' || c.cue === 'cheer' || c.cue === 'select' || c.cue === 'wake' || c.cue === 'check' || c.cue === 'hint') {
    S.bz.v += 2.2;
    S.bx.v -= 1;
  }
  if (c.cue === 'threatened') S.bx.v -= 1.5; // gulp: rocks back on the stick
  if (c.cue === 'deselect') S.bz.v += ph % 2 > 1 ? 1.2 : -1.2;
  if (I.cue === 'gameStart' && at(I.ct, 0.5, c.dt)) { S.bz.v += 1.8; S.bx.v += 1; }
  kickUpright(I, S.bx, S.bz, 1.2);
  const calm = 1 - M.dz * 0.7;
  const bx = spring(S.bx, Math.sin(t * 0.77 + ph * 1.3) * 0.03 * calm + (M.dfw + M.dz) * 0.07, 1.4, 0.1, dt, 0.16);
  const bz = spring(S.bz, Math.sin(t * 0.93 + ph) * 0.035 * calm + M.snore * 0.02, 1.4, 0.1, dt, 0.16);
  let ry = 0;
  if (I.cue === 'capture' || I.cue === 'spin') ry = twirl(I.ct - 0.1, 0.8);
  bodyRot(a, bx * A, ry, bz * A);
}

/** Fallback for any bones a model has that no per-type function handles yet. */
function generic(a, c) {
  const B = a.bones;
  if (B.arm_R) a._pose('arm_R', 0, 0, Math.sin(c.t * 1.0 + c.ph) * 0.05 - c.air * 0.2);
  if (B.arm_L) a._pose('arm_L', 0, 0, Math.sin(c.t * 1.2 + c.ph) * 0.05 + c.air * 0.2);
}

export const IDLES = { P: pawn, K: king, Q: queen, B: bishop, N: knight, R: rook, C: corndog };

export function runIdle(actor, ctx) {
  const I = actor.idle;
  if (I.beat === undefined) {
    I.beat = -1;
    I.lastBeat = -1;
    I.bt = 0;
    I.side = 1;
    I.nb = 1.5 + actor.rng() * 8;
    I.cue = null;
    I.ct = 0;
    I.def = false;
    I.defT = 0;
  }
  sense(actor, ctx, I);
  cueState(actor, ctx, I);
  const A = actor.reduced ? 0.5 : 1;
  const M = moods(actor, ctx, I, actor.reduced);
  // Corn Dog Mode: every piece wears the corndog model but keeps its chess type; rig by model
  const fn = IDLES[actor.model ?? actor.type];
  if (fn) fn(actor, ctx, I, A, actor.reduced, Math.min(ctx.dt, 0.05), M);
  else generic(actor, ctx);
  bodyMoods(actor, ctx, I, A, M);
}

// debug / E2E handle (tools/e2e/idles.mjs): benchmarks runIdle and inspects per-actor state
if (__DEV__ && typeof window !== 'undefined' && /[?&]debug(?!=(?:0|false|off)(?:&|$))(?:[=&]|$)/.test(window.location?.search || '')) {
  window.__beckyIdles = { runIdle, IDLES, stats: IDLE_STATS };
}
