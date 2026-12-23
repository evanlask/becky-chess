// Becky Chess trailer: shot list. Every shot is real in-game footage driven through window.beckyChess
// (plus the motion-graphics overlay). Durations are in bars of the game's polka (132 BPM, 2/4: one
// bar = 0.909 s), so cuts land on downbeats of the music.
//
// Shot fields
//   id, bars          name and length (bars of the polka)
//   page              'title' (boot to the title screen) | 'game' (boot straight into a 2-player game)
//   fresh             reload the page before this shot (clean state)
//   setup             async JS run in the page before the shot (virtual time steps while it runs)
//   pre               frames to simulate after setup, before recording (let things settle)
//   hud               'game' | 'clean' (HUD hidden, pops/dialogs/screens kept) | 'none'
//   cam               null (the game's own camera) | { orbit: { to, r0, r1, h0, h1, az0, az1 }, fov, fov1, ease }
//                     | { from, to, from1, to1, fov, fov1 } (squares like 'e4' are allowed for points)
//   events            [[seconds, js], …] fired during the shot (B = beckyChess, TR = director, W = world)
//   mg                motion graphics, times local to the shot (see trailer/lib/mograph.js)
//   in                transition into this shot: 'cut' | 'wipe' | 'wipe-rev' | 'flash'
//   sfx               extra sounds [{ at, cue, opts }] (local seconds), from the game's own cue set
//   safe916           note on how the shot reframes for a 9:16 cut

export const BAR = 60 / 132 * 2; // 0.909 s

const NAMES = "{ w: 'Becky', b: 'Frankie' }";
const game = (fen) => `if (W.cornDog) await B.eggs.cornDog(false); await B.loadFEN(${JSON.stringify(fen)}, { mode: '2p', names: ${NAMES} }); TR.hud('clean');`;
const wait = (s) => `await new Promise((r) => setTimeout(r, ${Math.round(s * 1000)}));`;
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// the neon "BECKY'S" sign on the back wall (centre of anchor_neon in the kitchen), and when it gets poked:
// three jabs inside the game's 2 s window, after the incoming wipe has cleared (about 0.45 s in)
const NEON = [-0.75, 4.1, -20.19];
const POKES = [0.65, 0.95, 1.25];

export const SHOTS = {
  // ---------------------------------------------------------------- cold open card
  open: {
    bars: 2, page: 'title', fresh: true, hud: 'none', pre: 30, mute: true,
    setup: "W.rig.az = W.rig.goal.az = 0.2;",
    mg: [{
      kind: 'card', t0: 0, t1: 99, bg: 'mustard', y: 0.47, lead: 150,
      lines: [
        { text: 'Now serving at Becky’s Famous Franks', fam: 'script', px: 58, at: 0.0, lead: 165 },
        { text: 'CHESS, WITH', px: 150, at: 0.2, lead: 150 },
        { text: 'EXTRA RELISH', px: 150, at: 0.45 },
      ],
      dogs: [{ x: 0.12, y: 0.22, w: 220, rot: -0.3, at: 0.6 }, { x: 0.88, y: 0.78, w: 240, rot: 0.25, at: 0.75 }],
    }],
    sfx: [{ at: 0.02, cue: 'ui' }, { at: 0.3, cue: 'hop' }, { at: 0.55, cue: 'hop', opts: { pitch: 3 } }],
    safe916: 'card relayouts itself (normalized coords); lines may need 2 rows each',
  },

  // ---------------------------------------------------------------- the title screen and its orbiting kitchen
  title: {
    bars: 3, page: 'title', hud: 'game', in: 'wipe', cam: null,
    setup: '',
    safe916: 'title panel is on the left in 16:9; the vertical cut uses the compact layout (panel centred)',
  },

  // ---------------------------------------------------------------- moves with hops and squash
  hop: {
    bars: 4, page: 'game', in: 'wipe', pre: 20,
    setup: game(START),
    cam: { orbit: { to: [0.4, 0.45, 0.9], r0: 7.2, r1: 6.0, h0: 3.0, h1: 2.4, az0: 76, az1: 90 }, fov: 32, focus: 3.0 },
    events: [[0.25, `await B.move('e2e4'); ${wait(0.15)} await B.move('e7e5'); ${wait(0.15)} await B.move('g1f3');`]],
    mg: [{ kind: 'callout', t0: 0.35, t1: 3.5, side: 'left', y: 0.78, title: 'EVERY MOVE HOPS', sub: 'Squash, stretch, boing.', color: 'ketchup' }],
    sfx: [{ at: 0.55, cue: 'ui' }],
    safe916: 'subject is the e/f files near centre; callout moves to the bottom centre',
  },

  // ---------------------------------------------------------------- a capture: CHOMP and the Doggy Bag
  chomp: {
    bars: 4, page: 'game', in: 'cut', pre: 20,
    setup: game('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2'),
    cam: { orbit: { to: [-0.4, 1.35, -0.3], r0: 6.8, r1: 5.6, h0: 2.6, h1: 2.3, az0: 26, az1: 40 }, fov: 32, focus: 2.6 },
    events: [[0.2, `await B.move('e4d5'); ${wait(0.25)} await B.move('d8d5');`]],
    mg: [{ kind: 'callout', t0: 1.0, t1: 3.55, side: 'right', y: 0.78, title: 'CHOMP!', sub: 'Captures go straight in the Doggy Bag.', color: 'mustard' }],
    safe916: 'capture square centred; the 3D word burst is already centred on it',
  },

  // ---------------------------------------------------------------- check and a sweating King
  check: {
    bars: 3, page: 'game', in: 'cut', pre: 20,
    setup: game('rnbqkbnr/ppp2ppp/8/3pp3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3'),
    cam: { orbit: { to: [-0.5, 0.9, -2.6], r0: 6.2, r1: 5.2, h0: 3.2, h1: 2.8, az0: -14, az1: -4 }, fov: 32, focus: 2.6 },
    events: [[0.2, "await B.move('f1b5');"]],
    mg: [{ kind: 'callout', t0: 0.9, t1: 2.65, side: 'left', y: 0.2, title: 'CHECK!', sub: 'The King is sweating mustard.', color: 'ketchup' }],
  },

  // ---------------------------------------------------------------- castling
  castle: {
    bars: 3, page: 'game', in: 'cut', pre: 20,
    setup: game('r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4'),
    cam: { orbit: { to: [2.5, 0.5, 3.3], r0: 5.0, r1: 4.4, h0: 1.8, h1: 1.6, az0: 25, az1: 12 }, fov: 32, focus: 2.4 },
    events: [[0.3, "await B.move('e1g1');"]],
    mg: [{ kind: 'callout', t0: 1.0, t1: 2.65, side: 'left', y: 0.22, title: 'BUN-KER DOWN!', sub: 'Castling, but make it saucy.', color: 'mustard' }],
  },

  // ---------------------------------------------------------------- promotion
  promote: {
    bars: 4, page: 'game', in: 'wipe', pre: 20,
    setup: game('8/4P1k1/8/8/8/8/6K1/8 w - - 0 1'),
    cam: { orbit: { to: 'e8', y: 1.1, r0: 6.0, r1: 5.0, h0: 2.6, h1: 2.0, az0: -20, az1: -5 }, fov: 30, focus: 2.4 },
    events: [[0.25, "B.move('e7e8');"], [1.5, "B.promo('q');"]],
    mg: [{ kind: 'callout', t0: 2.0, t1: 3.55, side: 'right', y: 0.2, title: 'GRADUATION DAY!', sub: 'Pigs in a Blanket grow up fast.', color: 'ketchup' }],
  },

  // ---------------------------------------------------------------- checkmate
  mate: {
    bars: 4, page: 'game', in: 'wipe', pre: 20, hud: 'clean', hide: ['dialog'], mute: ['dialog'],
    setup: game('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4'),
    // aimed above the board and pulled back: the game's capture word bursts a couple of units over f7
    cam: { orbit: { to: [0.8, 1.5, -2.4], r0: 7.4, r1: 8.6, h0: 3.6, h1: 4.6, az0: -24, az1: -8 }, fov: 34, focus: 3.2, ease: 'smoother' },
    events: [[0.2, "await B.move('h5f7');"]],
    mg: [{ kind: 'stamp', t0: 1.6, t1: 3.62, text: 'Becky Takes All!', fam: 'script', px: 120, y: 0.24, fill: '#f2b705', tilt: -0.07 }],
    sfx: [{ at: 1.62, cue: 'hop', opts: { pitch: -4 } }],
  },

  // ---------------------------------------------------------------- pick a team and an AI from the ladder
  setup: {
    bars: 3, page: 'title', fresh: true, hud: 'game', in: 'wipe', pre: 40,
    setup: "B.openScreen('setup', 'ai');",
    events: [
      [0.5, "document.querySelector('[data-level=\"2\"]')?.click();"],
      [1.0, "document.querySelector('[data-level=\"4\"]')?.click();"],
      [1.6, "document.querySelector('[data-side=\"b\"]')?.click();"],
    ],
    mg: [{ kind: 'callout', t0: 0.2, t1: 2.7, side: 'right', y: 0.84, title: 'PICK YOUR POISON', sub: 'Five AI franks, from mild to five-alarm.', color: 'ketchup' }],
    safe916: 'the setup card is centred in the compact layout',
  },

  // ---------------------------------------------------------------- squirting bottles
  squirt: {
    bars: 3, page: 'game', in: 'cut', pre: 20,
    setup: game(START),
    cam: { orbit: { to: [0, 0.6, 0], r0: 11, r1: 10, h0: 6.5, h1: 6.0, az0: 8, az1: -8 }, fov: 36, focus: 6 },
    events: [[0.2, "B.controller.propClicked('bottle_mustard');"], [1.1, "B.controller.propClicked('bottle_ketchup');"]],
    mg: [{ kind: 'callout', t0: 0.4, t1: 2.65, side: 'left', y: 0.2, title: 'PLAY WITH YOUR FOOD', sub: 'Everything in this kitchen squirts back.', color: 'mustard' }],
  },

  // ---------------------------------------------------------------- 2-player with the camera swing
  twop: {
    bars: 4, page: 'game', in: 'wipe', pre: 20, hud: 'game',
    setup: `B.settings.set('cameraSwing', true); await B.loadFEN(${JSON.stringify(START)}, { mode: '2p', names: { w: 'Becky', b: 'Frankie' } });`,
    events: [[0.2, `await B.move('d2d4'); ${wait(0.2)} await B.move('d7d5');`], [3.5, "B.settings.set('cameraSwing', false);"]],
    mg: [{ kind: 'callout', t0: 0.4, t1: 3.55, side: 'right', y: 0.86, title: 'PASS THE BUNS', sub: '2 players, one screen. The table spins.', color: 'ketchup' }],
  },

  // ---------------------------------------------------------------- Meet the Dogs
  meet: {
    bars: 3, page: 'title', fresh: true, hud: 'game', in: 'wipe', pre: 40,
    setup: "B.openScreen('meet');",
    mg: [{ kind: 'callout', t0: 0.3, t1: 2.65, side: 'left', y: 0.86, title: 'MEET THE DOGS', sub: 'Every piece has a bio. Some overshare.', color: 'mustard' }],
  },

  // ---------------------------------------------------------------- easter egg: hot-dog rain (poke the neon sign 3 times)
  // The game also rains on B-E-C-K-Y typed, but poking the sign works with any input, so that's the
  // one shown: a gloved finger (the pieces' own white gloves, never a cursor) jabs the real prop 3
  // times through the same propClicked path a click or tap takes, then the camera pulls back for the rain.
  rain: {
    bars: 4, page: 'game', in: 'wipe', pre: 20,
    setup: game(START),
    cam: { from: [-0.7, 4.1, -9.6], to: NEON, from1: [0.8, 6.2, 10.2], to1: [-0.3, 1.4, -4.5], fov: 34, fov1: 40, t0: 1.45, t1: 2.75, focus: 6 },
    events: POKES.map((t) => [t, "B.controller.propClicked('neon');"]),
    mg: [
      { kind: 'poke', t0: 0, t1: 2.0, at3d: [NEON[0] + 1.2, NEON[1] - 0.35, NEON[2]], hits: POKES, from: 0.5, size: 360 },
      { kind: 'sticker', t0: 2.1, t1: 3.6, x: 0.83, y: 0.6, text: 'POKE THE\nNEON', r: 150, px: 46, color: 'ketchup' },
    ],
    safe916: 'the sign fills the width at the start; the pull-back keeps the table centred',
  },

  // ---------------------------------------------------------------- easter egg: Corn Dog Mode
  corn: {
    bars: 3, page: 'game', in: 'cut', pre: 20,
    setup: game(START),
    cam: { orbit: { to: [0, 0.5, 1.6], r0: 7.5, r1: 6.8, h0: 3.4, h1: 3.0, az0: 18, az1: 8 }, fov: 32, focus: 3 },
    events: [[0.2, "B.eggs.cornDog(true);"], [2.6, "B.eggs.cornDog(false);"]],
    mg: [{ kind: 'sticker', t0: 0.6, t1: 2.65, x: 0.18, y: 0.24, text: 'SECRET\nMENU', r: 140, px: 46, color: 'mustard' }],
  },

  // ---------------------------------------------------------------- napping pieces
  doze: {
    bars: 3, page: 'game', in: 'cut', pre: 20,
    setup: game(START) + " for (let i = 0; i < 6; i++) B.controller.tickIdle(performance.now() + 1e9 + i * 1e5, 0);",
    cam: { orbit: { to: [0, 0.6, 2.6], r0: 6.5, r1: 5.8, h0: 2.4, h1: 2.1, az0: -6, az1: 6 }, fov: 30, focus: 2.6 },
    mg: [{ kind: 'callout', t0: 0.3, t1: 2.65, side: 'right', y: 0.2, title: 'ZZZ…', sub: 'Leave them alone too long and they nap.', color: 'mustard' }],
  },

  // ---------------------------------------------------------------- the receipt move list
  receipt: {
    bars: 3, page: 'game', in: 'wipe', pre: 20, hud: 'game',
    setup: game('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3') + " TR.hud('game');",
    events: [[0.1, "await B.move('f1c4'); await B.move('g8f6'); await B.move('d2d3'); await B.move('f8c5');"]],
    mg: [{ kind: 'callout', t0: 0.4, t1: 2.65, side: 'left', y: 0.84, title: 'ORDER UP', sub: 'Your moves, itemised on the receipt.', color: 'ketchup' }],
  },

  // ---------------------------------------------------------------- the phone layout, live, in a drawn slab
  // `live` boots a second copy of the game at a phone viewport (390x844 CSS px, DPR 3, mobile + touch
  // emulation) and plays it frame-locked to this shot; the `device` element shows those frames inside a
  // plain rounded slab (no notch, buttons or logo, so it reads as any phone) on the trailer's card.
  phone: {
    bars: 3, page: 'game', in: 'cut', hud: 'none', mute: true,
    live: {
      name: 'phone', size: [390, 844], dpr: 3, page: 'game', hud: 'game', pre: 30,
      setup: game(START),
      events: [[0.15, `await B.move('e2e4'); ${wait(0.12)} await B.move('e7e5'); ${wait(0.12)} await B.move('g1f3');`]],
    },
    mg: [
      { kind: 'card', t0: 0, t1: 99, bg: 'ketchup', lines: [] },
      { kind: 'device', t0: 0, t1: 99, img: 'phone', x: 0.69, y: 0.5, h: 860, tilt: 0.035, at: 0.02 },
      { kind: 'callout', t0: 0.25, t1: 2.65, side: 'left', x: 0.05, y: 0.5, title: 'POCKET-SIZED', sub: 'Plays on big screens and small ones.', color: 'mustard', px: 96 },
    ],
    sfx: [{ at: 0.05, cue: 'ui' }],
    safe916: 'the slab centres and the callout drops below it',
  },

  // ---------------------------------------------------------------- end card
  end: {
    bars: 4, page: 'game', in: 'wipe-rev', hud: 'none', mute: true,
    mg: [{ kind: 'endcard', t0: 0, t1: 99, tagline: 'Wiener Takes All™', cta: 'FIRE UP THE GRILL!', fade: 0.45 }],
    sfx: [{ at: 0.1, cue: 'hop' }, { at: 0.4, cue: 'hop', opts: { pitch: 2 } }, { at: 1.0, cue: 'ui' }, { at: 1.5, cue: 'confetti', opts: { intensity: 0.7 } }],
    safe916: 'end card relayouts (normalized coords)',
  },
};

/** Cuts: ordered shot ids. 'poc' is the 15–20 s proof of concept. */
export const CUTS = {
  poc: ['open', 'title', 'hop', 'chomp', 'mate', 'end'],
  full: ['open', 'title', 'setup', 'hop', 'chomp', 'check', 'castle', 'promote', 'squirt', 'twop', 'meet', 'rain', 'corn', 'doze', 'receipt', 'phone', 'mate', 'end'],
};
