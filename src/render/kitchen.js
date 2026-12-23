// Kitchen: the back kitchen of Becky's Famous Franks (assets/kitchen.glb, built by
// art/blender/kitchen.py).
// Materials:
//   kitchen_baked  unlit: palette × COLOR_0 × 2 (the light is baked into Col at half scale)
//   kitchen_lit    the table top: live key light + shadows, baked _AO on indirect light
//   kitchen_glow   bulbs, neon, sign: palette × COLOR_0 × intensity (bloom arrives with the post pipeline)
//   kitchen_glass  window pane: hidden (a cartoon window is open air; saves a draw and a program)
// Animated nodes spin, breathe and wag; anchors get canvas-text decals (neon, clock, signs, tickets);
// clickables are sphere hit tests that trigger little reactions (easter eggs).
import * as THREE from 'three';
import { fixPaletteTextures, patchAO } from './materials.js';
import { COPY } from '../content/copy.js';

const DEG = Math.PI / 180;
const b2t = (v) => new THREE.Vector3(v[0], v[2], -v[1]); // Blender axes -> three.js

// the faces the kitchen's canvas text uses (menu, tickets, signs, clock)
const CANVAS_FONTS = ['500 16px Fredoka', '600 16px Fredoka', '16px Pacifico', '16px "Luckiest Guy"'];
const fontsLoaded = () => !document.fonts || CANVAS_FONTS.every((f) => document.fonts.check(f));
let fontsReady = null;

function canvasTex(w, h, draw, { refont = true } = {}) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d');
  draw(g, w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  // drawn before the fonts arrived, the text would stay in a fallback face: draw it again once they're in
  // (resetting the width clears the canvas and its state; the draws are seeded, so only the text changes)
  if (refont && !fontsLoaded()) {
    fontsReady ??= Promise.all(CANVAS_FONTS.map((f) => document.fonts.load(f))).catch(() => {});
    fontsReady.then(() => {
      cv.width = w;
      draw(g, w, h);
      tex.needsUpdate = true;
    });
  }
  return { tex, g, cv };
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// The desert seen through the window (the backdrop: sky, mesas, horizon band). It needs the camera's far plane
// in world.js to reach it (clipped, the window shows the flat cream clear colour). It partly blooms: a material clone (same program) whose lower opacity writes the
// bloom mask (post.js), so the opening spills a soft light onto the frame and sill.
const WINDOW_GLOW = 0.4;
function litWindow(mesh) {
  if (!mesh) return;
  const m = mesh.material.clone();
  m.opacity = 1 - WINDOW_GLOW;
  mesh.material = m;
}

export function createKitchen(gltf, { scene }) {
  const root = gltf.scene.getObjectByName('kitchen') || gltf.scene;
  const mats = new Map();
  // Bloom mask: the scene target's alpha is 1 - glow (post.js blooms glow pixels only). Every unlit
  // kitchen material uses the same "replace" blend (colour and alpha written as-is), so baked and glow
  // still share one program; glow just writes alpha 0 through its opacity.
  const unlit = (src, factor, { glow = false } = {}) => {
    const map = src.emissiveMap || src.map;
    const m = new THREE.MeshBasicMaterial({
      map, vertexColors: true, side: THREE.DoubleSide, opacity: glow ? 0 : 1,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.ZeroFactor,
    });
    m.color.setRGB(factor, factor, factor, THREE.LinearSRGBColorSpace);
    m.name = src.name;
    fixPaletteTextures(m);
    return m;
  };
  const anims = {};
  const anchors = {};
  const clickables = [];
  root.traverse((o) => {
    if (o.isMesh) {
      const src = o.material;
      let mat = mats.get(src);
      if (!mat) {
        if (src.name === 'kitchen_lit') {
          mat = src;
          fixPaletteTextures(mat);
          mat.vertexColors = true;
          mat.roughness = 1;
          mat.metalness = 0;
          patchAO(mat, { direct: 0.15, specular: 0.8, wood: true });
        } else if (src.name === 'kitchen_glow') {
          mat = unlit(src, 1.35, { glow: true });
        } else if (src.name === 'kitchen_glass') {
          mat = null;
        } else {
          mat = unlit(src, 2);
        }
        mats.set(src, mat);
      }
      if (!mat) {
        o.visible = false;
      } else {
        o.material = mat;
      }
      o.castShadow = false;
      o.receiveShadow = mat?.name === 'kitchen_lit';
      o.matrixAutoUpdate = o.name.startsWith('anim_');
      if (!o.matrixAutoUpdate) o.updateMatrix();
    }
    if (o.name.startsWith('anim_')) anims[o.name] = o;
    else if (o.name.startsWith('anchor_')) anchors[o.name] = o;
    else if (o.name.startsWith('clickable_')) clickables.push({ name: o.name.slice('clickable_'.length), node: o, radius: o.userData.radius ?? 2 });
  });
  scene.add(root);
  root.updateMatrixWorld(true);
  litWindow(root.getObjectByName('kitchen_static_baked_backdrop'));

  // ------------------------------------------------------------------ animation state
  const rest = new Map();
  for (const [name, o] of Object.entries(anims)) rest.set(name, { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
  const rollers = Object.keys(anims).filter((n) => n.startsWith('anim_roller_')).map((n) => anims[n]);
  const blocks = ['B', 'E', 'C', 'K', 'Y'].map((k) => anims[`anim_block_${k}`]).filter(Boolean);
  const st = {
    t: 0, signAngle: 0, rollAngle: 0, rollBoost: 0,
    dogWake: 0, blockT: -1, cuckooT: -1, neonFlicker: 0,
  };
  if (anims.anim_cuckoo) anims.anim_cuckoo.visible = false;
  const _q = new THREE.Quaternion();
  const AX = {
    sign: b2t(anims.anim_sign_hotdog?.userData.spin_axis || [0, 0, 1]).normalize(),
    roller: b2t(rollers[0]?.userData.spin_axis || [1, 0, 0]).normalize(),
    tail: b2t(anims.anim_dog_tail?.userData.wag_axis || [0, 0, 1]).normalize(),
    cuckoo: b2t(anims.anim_cuckoo?.userData.pop_dir || [0, 1, 0]).normalize(),
    dogEar: b2t(anims.anim_dog_ear?.userData.twitch_axis || [0, 0, 1]).normalize(),
  };
  // napping dachshund's wake beat: the peek eye and the twitching ear ride on the body (breaths + hop);
  // both are optional
  for (const n of [anims.anim_dog_eye, anims.anim_dog_ear]) {
    if (!n || !anims.anim_dog_body) continue;
    anims.anim_dog_body.attach(n);
    rest.set(n.name, { p: n.position.clone(), q: n.quaternion.clone(), s: n.scale.clone() });
  }
  if (anims.anim_dog_eye) anims.anim_dog_eye.visible = false;
  const dogSmooth = (e0, e1, x) => { const u = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return u * u * (3 - 2 * u); };

  // ------------------------------------------------------------------ decals on anchors
  const decals = [];
  const addDecal = (anchor, w, h, tex, { glow = false, offset = 0.03 } = {}) => {
    if (!anchor) return null;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: !glow });
    if (glow) {
      mat.color.setRGB(1.25, 1.25, 1.25, THREE.LinearSRGBColorSpace);
      // normal colour blend; alpha: dst - a^2, so the lit strokes mark themselves for bloom (post.js)
      Object.assign(mat, {
        blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        blendEquationAlpha: THREE.ReverseSubtractEquation, blendSrcAlpha: THREE.SrcAlphaFactor, blendDstAlpha: THREE.OneFactor,
      });
    }
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.z = offset;
    mesh.renderOrder = 2;
    anchor.add(mesh);
    decals.push(mesh);
    return mesh;
  };

  // neon "BECKY'S" (flickers when clicked)
  const neonA = anchors.anchor_neon;
  let neonMesh = null;
  if (neonA) {
    const W = neonA.userData.width ?? 9.3;
    const H = neonA.userData.height ?? 2.8;
    const { tex } = canvasTex(1024, Math.round(1024 * H / W), (g, w, h) => {
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `${Math.round(h * 0.62)}px Pacifico, cursive`;
      for (const [blur, color, lw] of [[38, 'rgba(255,80,70,0.9)', 18], [18, 'rgba(255,120,100,0.9)', 10], [0, '#FFE3DA', 5]]) {
        g.shadowColor = color;
        g.shadowBlur = blur;
        g.strokeStyle = color;
        g.lineWidth = lw;
        g.strokeText(COPY.app.neon, w / 2, h * 0.52);
      }
      g.shadowBlur = 0;
      g.fillStyle = '#FFF5F0';
      g.fillText(COPY.app.neon, w / 2, h * 0.52);
    });
    neonMesh = addDecal(neonA, W * 0.94, H * 0.9, tex, { glow: true });
  }

  // "DAYS SINCE LAST GRILL FIRE: 0"
  const days = anchors.anchor_days_sign;
  if (days) {
    const W = days.userData.width ?? 4.6;
    const H = days.userData.height ?? 1.5;
    const { tex } = canvasTex(768, Math.round(768 * H / W), (g, w, h) => {
      g.fillStyle = '#3B2414';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      // sized by height but shrunk to fit the width, so a narrower sign never clips the words
      const fit = (font, px, text, maxW) => {
        g.font = font(px);
        const m = g.measureText(text).width;
        if (m > maxW) g.font = font(Math.floor(px * maxW / m));
      };
      const words = (px) => `600 ${px}px Fredoka, sans-serif`;
      fit(words, Math.round(h * 0.17), 'DAYS SINCE LAST', w * 0.62);
      g.fillText('DAYS SINCE LAST', w * 0.36, h * 0.3);
      g.fillText('GRILL FIRE', w * 0.36, h * 0.62);
      fit((px) => `${px}px "Luckiest Guy", sans-serif`, Math.round(h * 0.62), '0', w * 0.26);
      g.fillStyle = '#D7261E';
      g.fillText('0', w * 0.8, h * 0.52);
    });
    addDecal(days, W * 0.9, H * 0.8, tex);
  }

  // chalkboard menu: the AI ladder as today's specials (chalk dust, an eraser swirl, rough
  // multi-pass chalk lettering, dotted leaders, coloured chalk prices, doodles and a cheeky footnote)
  const menu = anchors.anchor_menu_board;
  if (menu) {
    const W = menu.userData.width ?? 8;
    const H = menu.userData.height ?? 3.4;
    const { tex } = canvasTex(1024, Math.round(1024 * H / W), (g, w, h) => {
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      // dust: soft smudges, then an eraser's half-wiped swirl
      for (let i = 0; i < 26; i++) {
        const x = rnd() * w, y = rnd() * h, r = 40 + rnd() * 140;
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, `rgba(235,240,230,${0.035 + rnd() * 0.05})`);
        gr.addColorStop(1, 'rgba(235,240,230,0)');
        g.fillStyle = gr;
        g.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
      g.lineCap = 'round';
      for (let i = 0; i < 9; i++) {
        g.strokeStyle = `rgba(230,236,228,${0.018 + 0.02 * rnd()})`;
        g.lineWidth = 30 + rnd() * 30;
        g.beginPath();
        const r0 = 120 + rnd() * 160, a0 = Math.PI * (0.9 + 0.5 * rnd());
        g.arc(w * (0.55 + 0.4 * rnd()), h * (0.6 + 0.5 * rnd()), r0, a0, a0 + 0.5 + 0.6 * rnd());
        g.stroke();
      }
      const chalk = (text, x, y, font, color, align = 'left', passes = 4) => {
        g.font = font;
        g.textAlign = align;
        g.textBaseline = 'middle';
        for (let p = 0; p < passes; p++) {
          g.globalAlpha = p === 0 ? 0.85 : 0.28;
          g.fillStyle = color;
          g.fillText(text, x + (rnd() - 0.5) * 2.4, y + (rnd() - 0.5) * 2.4);
        }
        g.globalAlpha = 1;
      };
      const WHITE = 'rgba(250,250,244,0.95)', YELLOW = '#F7DE7A', PINK = '#F5B3B8', BLUE = '#B9DDEB';
      chalk("Today's Specials", w / 2, h * 0.15, `${Math.round(h * 0.15)}px Pacifico, cursive`, WHITE, 'center', 5);
      // squiggle underline
      g.strokeStyle = YELLOW;
      g.lineWidth = 4;
      g.beginPath();
      for (let x = w * 0.33; x <= w * 0.67; x += 6) g.lineTo(x, h * 0.265 + Math.sin(x * 0.09) * 3.5);
      g.stroke();
      const prices = ['1.99', '2.49', '3.99', '6.49', '9.99'];
      const fs = Math.round(h * 0.08);
      g.font = `500 ${fs}px Fredoka, sans-serif`;
      COPY.ai.forEach((ai, i) => {
        const y = h * (0.37 + i * 0.105);
        chalk(ai.name, w * 0.1, y, `500 ${fs}px Fredoka, sans-serif`, WHITE);
        g.font = `500 ${fs}px Fredoka, sans-serif`;
        const end = w * 0.1 + g.measureText(ai.name).width + 14;
        g.fillStyle = 'rgba(240,240,232,0.5)';
        for (let x = end; x < w * 0.78; x += 13) g.fillRect(x, y + fs * 0.22, 4, 4);
        chalk('$' + prices[i], w * 0.9, y, `600 ${fs}px Fredoka, sans-serif`, i % 2 ? PINK : YELLOW, 'right');
      });
      chalk('* Ask about our buns.', w * 0.1, h * 0.92, `${Math.round(h * 0.062)}px Pacifico, cursive`, BLUE, 'left', 3);
      chalk('No substitutions. (Fine. Substitutions.)', w * 0.9, h * 0.92, `500 ${Math.round(h * 0.05)}px Fredoka, sans-serif`,
        'rgba(240,240,232,0.8)', 'right', 3);
      // doodles: a hot dog (top left) and two stars (top right)
      g.save();
      g.translate(w * 0.13, h * 0.15);
      g.rotate(-0.12);
      g.lineWidth = 4;
      g.strokeStyle = YELLOW;
      roundRect(g, -52, -10, 104, 30, 15); g.stroke();
      g.strokeStyle = PINK;
      roundRect(g, -62, -18, 124, 22, 11); g.stroke();
      g.strokeStyle = YELLOW;
      g.beginPath();
      for (let k = 0; k <= 8; k++) g.lineTo(-44 + k * 11, -7 + (k % 2 ? -6 : 0));
      g.stroke();
      g.restore();
      const star = (cx, cy, r) => {
        g.beginPath();
        for (let k = 0; k < 10; k++) {
          const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r;
          g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
        }
        g.closePath();
        g.stroke();
      };
      g.strokeStyle = PINK; g.lineWidth = 3.5; star(w * 0.85, h * 0.12, 22);
      g.strokeStyle = WHITE; g.lineWidth = 3; star(w * 0.9, h * 0.2, 13);
      // chalk grain: knock tiny holes out of everything drawn so far
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 9000; i++) {
        g.fillStyle = `rgba(0,0,0,${0.25 + rnd() * 0.5})`;
        g.fillRect(rnd() * w, rnd() * h, 1.6, 1.6);
      }
      g.globalCompositeOperation = 'source-over';
    });
    addDecal(menu, W * 0.99, H * 0.98, tex);
  }

  // order tickets on the rail (five tickets with a perforated header, ruled lines, a pen note, a
  // stamp or a coffee ring, and a torn bottom edge; cheeky copy)
  const rail = anchors.anchor_ticket_rail;
  if (rail) {
    const L = rail.userData.length ?? 9.2;
    const orders = [
      { num: '#0039', tbl: 'TBL 4', time: '11:52', a: '2 dogs, all the way', b: 'extra relish', note: 'EXTRA. extra.', ring: true },
      { num: '#0040', tbl: 'TBL 9', time: '11:54', a: '1 corn dog', b: 'hold the corn', note: '...so, a dog?' },
      { num: '#0041', tbl: 'TBL 2', time: '11:55', a: '3 brats', b: 'NO ketchup!!', note: "we're not animals", stamp: 'RUSH' },
      { num: '#0042', tbl: 'TO GO', time: '11:57', a: '1 foot-long', b: "it's not the size,", note: "it's the relish" },
      { num: '#0043', tbl: 'TBL 6', time: '11:58', a: '1 Wurst-Case', b: 'with everything', note: 'pray for table 6', stamp: "86'D ONIONS" },
    ];
    // spaced by the tickets actually drawn (the rail may have room for more than there are orders)
    const n = Math.min(rail.userData.count ?? orders.length, orders.length);
    orders.slice(0, n).forEach((o, i) => {
      const { tex } = canvasTex(256, 420, (g, w, h) => {
        // paper with a torn bottom edge
        g.beginPath();
        g.moveTo(4, 4);
        g.lineTo(w - 4, 4);
        let x = w - 4;
        const teeth = 11;
        for (let k = 1; k <= teeth; k++) {
          const nx = w - 4 - (w - 8) * k / teeth;
          g.lineTo((x + nx) / 2, h - 4 - ((k * 37 + i * 11) % 9));
          g.lineTo(nx, h - 14 - ((k * 53 + i * 7) % 7));
          x = nx;
        }
        g.closePath();
        const pg = g.createLinearGradient(0, 0, w, h);
        pg.addColorStop(0, '#FFFEF6');
        pg.addColorStop(1, '#F3EEDD');
        g.fillStyle = pg;
        g.fill();
        g.save();
        g.clip();
        // header band + perforation
        g.fillStyle = '#D7261E';
        g.fillRect(0, 0, w, 40);
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = 'rgba(120,90,60,0.35)';
        for (let px = 10; px < w; px += 12) g.beginPath(), g.arc(px, 52, 2.2, 0, Math.PI * 2), g.fill();
        // faint ruled lines
        g.strokeStyle = 'rgba(110,150,190,0.22)';
        g.lineWidth = 1.5;
        for (let y = 150; y < h - 30; y += 46) { g.beginPath(); g.moveTo(14, y); g.lineTo(w - 14, y); g.stroke(); }
        g.fillStyle = '#3B2414';
        g.font = '600 28px Fredoka, sans-serif';
        g.fillText(`ORDER ${o.num}`, w / 2, 86);
        g.font = '500 17px Fredoka, sans-serif';
        g.textAlign = 'left';
        g.fillText(o.tbl, 18, 118);
        g.textAlign = 'right';
        g.fillText(o.time, w - 18, 118);
        // the order in ballpoint, the note in red pen
        g.textAlign = 'center';
        g.fillStyle = '#23304F';
        g.font = '24px Pacifico, cursive';
        g.fillText(o.a, w / 2, 176);
        g.fillText(o.b, w / 2, 222);
        g.fillStyle = '#C21E17';
        g.font = '21px Pacifico, cursive';
        g.save();
        g.translate(w / 2, 276);
        g.rotate(-0.06);
        g.fillText(o.note, 0, 0);
        g.restore();
        g.strokeStyle = '#C21E17';
        g.lineWidth = 2.5;
        g.beginPath(); g.moveTo(w * 0.24, 294); g.quadraticCurveTo(w / 2, 300, w * 0.78, 290); g.stroke();
        if (o.stamp) {
          g.save();
          g.translate(w / 2, 344);
          g.rotate(-0.2);
          g.globalAlpha = 0.75;
          g.strokeStyle = '#D7261E';
          g.fillStyle = '#D7261E';
          g.lineWidth = 4;
          const sw = o.stamp.length > 6 ? 196 : 130;
          roundRect(g, -sw / 2, -22, sw, 44, 8);
          g.stroke();
          g.font = `${o.stamp.length > 6 ? 22 : 28}px "Luckiest Guy", sans-serif`;
          g.fillText(o.stamp, 0, 3);
          g.restore();
        }
        if (o.ring) {   // coffee ring
          g.strokeStyle = 'rgba(140,90,40,0.28)';
          g.lineWidth = 6;
          g.beginPath(); g.arc(w * 0.68, 350, 44, 0.3, Math.PI * 1.85); g.stroke();
          g.lineWidth = 2;
          g.beginPath(); g.arc(w * 0.68, 350, 50, 0.1, Math.PI * 1.2); g.stroke();
        }
        g.restore();
      });
      const m = addDecal(rail, 1.3, 1.3 * 420 / 256, tex, { offset: 0.06 });
      m.position.x = (i - (n - 1) / 2) * (L / n);
      m.position.y = -1.155 + ((i * 3) % 4) * 0.012;
      m.rotation.z = [-0.05, 0.035, -0.02, 0.055, -0.04][i % 5];
    });
  }

  // the hot-dog clock shows the real time (a cream enamel dial drawn opaque, so the baked face can't
  // go muddy; minute track, hot-dog hour hand, mustard minute hand, ketchup second hand with a drop
  // counterweight, a script badge and a soft glass glint)
  const clockA = anchors.anchor_clock_face;
  let clock = null;
  if (clockA) {
    const R = clockA.userData.radius ?? 1.4;
    const c = canvasTex(512, 512, () => {}, { refont: false }); // drawClock repaints it every second
    clock = { ...c, mesh: addDecal(clockA, R * 2, R * 2, c.tex), last: -1 };
  }
  const drawClock = (now) => {
    if (!clock) return;
    const { g, tex } = clock;
    const s = 512;
    const R = 256;
    g.clearRect(0, 0, s, s);
    g.save();
    g.translate(s / 2, s / 2);
    const dial = g.createRadialGradient(-40, -60, 20, 0, 0, R);
    dial.addColorStop(0, '#FFFBF0');
    dial.addColorStop(0.75, '#F8EED8');
    dial.addColorStop(1, '#E9D6B2');
    g.fillStyle = dial;
    g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(160,110,60,0.35)';
    g.lineWidth = 3;
    g.beginPath(); g.arc(0, 0, 214, 0, Math.PI * 2); g.stroke();
    // minute track
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2;
      const big = i % 5 === 0;
      g.strokeStyle = big ? '#5A3A22' : 'rgba(90,58,34,0.55)';
      g.lineWidth = big ? 6 : 2.5;
      g.lineCap = 'round';
      const r0 = big ? 196 : 204, r1 = 214;
      g.beginPath();
      g.moveTo(Math.sin(a) * r0, -Math.cos(a) * r0);
      g.lineTo(Math.sin(a) * r1, -Math.cos(a) * r1);
      g.stroke();
    }
    g.fillStyle = '#4A2E1A';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let i = 1; i <= 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.font = i % 3 === 0 ? '600 50px Fredoka, sans-serif' : '600 38px Fredoka, sans-serif';
      g.fillText(String(i), Math.sin(a) * 160, -Math.cos(a) * 160 + 2);
    }
    g.fillStyle = '#D7261E';
    g.font = '30px Pacifico, cursive';
    g.fillText('Becky’s', 0, 50);   // below the hub (at -78 the hour hand covered it near 12)
    g.fillStyle = 'rgba(90,58,34,0.75)';
    g.font = '600 15px Fredoka, sans-serif';
    g.fillText('FAMOUS FRANKS', 0, 88);
    const hr = now.getHours() % 12 + now.getMinutes() / 60;
    const mn = now.getMinutes() + now.getSeconds() / 60;
    // hour hand: a little hot dog in a bun
    g.save();
    g.rotate((hr / 12) * Math.PI * 2);
    g.fillStyle = 'rgba(60,30,10,0.18)';
    roundRect(g, -14, -116, 28, 136, 14); g.fill();
    g.fillStyle = '#E2B06A';
    roundRect(g, -17, -110, 34, 124, 17); g.fill();
    g.fillStyle = '#B9483A';
    roundRect(g, -10, -122, 20, 144, 10); g.fill();
    g.strokeStyle = '#F2B705';
    g.lineWidth = 4;
    g.lineJoin = 'round';
    g.beginPath();
    for (let k = 0; k <= 8; k++) g.lineTo(k % 2 ? 5 : -5, -110 + k * 14);
    g.stroke();
    g.restore();
    // minute hand: tapered mustard with a dark edge
    g.save();
    g.rotate((mn / 60) * Math.PI * 2);
    g.fillStyle = '#E3A400';
    g.strokeStyle = '#7A4A12';
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(-9, 24); g.lineTo(-5, -170); g.quadraticCurveTo(0, -186, 5, -170); g.lineTo(9, 24); g.closePath();
    g.fill(); g.stroke();
    g.restore();
    // second hand: ketchup red, with a drop counterweight
    g.save();
    g.rotate((now.getSeconds() / 60) * Math.PI * 2);
    g.strokeStyle = '#D7261E';
    g.fillStyle = '#D7261E';
    g.lineWidth = 3.5;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(0, 46); g.lineTo(0, -192); g.stroke();
    g.beginPath(); g.moveTo(0, 36); g.quadraticCurveTo(13, 56, 0, 66); g.quadraticCurveTo(-13, 56, 0, 36); g.fill();
    g.restore();
    g.fillStyle = '#5A3A22';
    g.beginPath(); g.arc(0, 0, 15, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#F2B705';
    g.beginPath(); g.arc(0, 0, 7, 0, Math.PI * 2); g.fill();
    // glass glint
    g.strokeStyle = 'rgba(255,255,255,0.45)';
    g.lineWidth = 14;
    g.lineCap = 'round';
    g.beginPath(); g.arc(0, 0, 186, Math.PI * 1.12, Math.PI * 1.38); g.stroke();
    g.lineWidth = 6;
    g.beginPath(); g.arc(0, 0, 186, Math.PI * 1.43, Math.PI * 1.5); g.stroke();
    g.restore();
    tex.needsUpdate = true;
  };

  // ------------------------------------------------------------------ api
  const _sph = new THREE.Sphere();
  const _wp = new THREE.Vector3();
  const api = {
    root, anims, anchors, clickables,
    /** Nearest clickable prop hit by a ray (or null). */
    pick(ray) {
      let best = null;
      let bestT = Infinity;
      for (const c of clickables) {
        c.node.getWorldPosition(_wp);
        _sph.set(_wp, c.radius);
        if (_sph.containsPoint(ray.origin)) continue; // camera inside a click sphere: intersectSphere would return its exit point and steal the pick
        const hit = ray.intersectSphere(_sph, new THREE.Vector3());
        if (!hit) continue;
        const t = hit.distanceTo(ray.origin);
        if (t < bestT) { bestT = t; best = c.name; }
      }
      return best;
    },
    /** A prop was clicked: animate it. Returns the sound cue to play. */
    react(name) {
      switch (name) {
        case 'dog': st.dogWake = 1; return 'bark';
        case 'roller_grill': st.rollBoost = 1; return 'select';
        case 'clock': st.cuckooT = 0; return 'cuckoo';
        case 'neon': st.neonFlicker = 1.2; return 'buzz';
        case 'blocks': st.blockT = 0; return 'poke';
        case 'bottle_mustard':
        case 'bottle_ketchup': return 'squirt';
        default: return null;
      }
    },
    squirtAnchor(team) {
      return anchors[`anchor_squirt_${team}`] || null;
    },
    update(dt) {
      st.t += dt;
      const t = st.t;
      // giant hot dog on the roadside sign
      const sign = anims.anim_sign_hotdog;
      if (sign) {
        st.signAngle += (sign.userData.spin_rate ?? 0.7) * dt;
        sign.quaternion.copy(rest.get(sign.name).q).multiply(_q.setFromAxisAngle(AX.sign, st.signAngle));
      }
      // roller grill (a click makes it race for a few seconds)
      st.rollBoost = Math.max(0, st.rollBoost - dt * 0.3);
      st.rollAngle += (rollers[0]?.userData.spin_rate ?? 1.1) * (1 + st.rollBoost * 6) * dt;
      for (const r of rollers) r.quaternion.copy(rest.get(r.name).q).multiply(_q.setFromAxisAngle(AX.roller, st.rollAngle));
      // napping dachshund: slow breaths; a click wakes it for a happy wag
      st.dogWake = Math.max(0, st.dogWake - dt * 0.25);
      const body = anims.anim_dog_body;
      // the wake-up hop lifts the body and the tail together (the tail is its own node)
      const hop = st.dogWake > 0.7 ? Math.max(0, Math.sin((1 - st.dogWake) / 0.3 * Math.PI * 3)) * 0.35 : 0;
      if (body) {
        const bs = body.userData.breathe_scale || [0, 0.03, 0.06];
        const b = Math.sin(t * Math.PI * 2 * (body.userData.breathe_hz ?? 0.22)) * 0.5 + 0.5;
        const rs = rest.get(body.name).s;
        body.scale.set(rs.x * (1 + bs[0] * b), rs.y * (1 + bs[2] * b), rs.z * (1 + bs[1] * b));
        body.position.y = rest.get(body.name).p.y + hop;
      }
      const tail = anims.anim_dog_tail;
      if (tail) {
        const hz = (tail.userData.wag_hz ?? 1.1) * (1 + st.dogWake * 4);
        const amp = (tail.userData.wag_deg ?? 18) * DEG * (1 + st.dogWake * 0.8);
        tail.quaternion.copy(rest.get(tail.name).q).multiply(_q.setFromAxisAngle(AX.tail, Math.sin(t * Math.PI * 2 * hz) * amp));
        tail.position.y = rest.get(tail.name).p.y + hop;
      }
      // wake beat (s since the click): one eye peeks open with a slow blink, the near ear twitches, the tail thumps
      const wakeT = st.dogWake > 0 ? (1 - st.dogWake) / 0.25 : -1;
      const dogEye = anims.anim_dog_eye;
      if (dogEye) {
        let open = wakeT < 0 ? 0 : dogSmooth(0.3, 0.55, wakeT) * (1 - dogSmooth(2.2, 2.6, wakeT));
        open *= 1 - 0.9 * Math.exp(-(((wakeT - 1.95) / 0.09) ** 2));
        dogEye.visible = open > 0.03;
        const rs = rest.get(dogEye.name).s;
        dogEye.scale.set(rs.x, rs.y * Math.max(0.05, open), rs.z);
      }
      const dogEar = anims.anim_dog_ear;
      if (dogEar) {
        const env = wakeT < 0 ? 0 : dogSmooth(0.15, 0.3, wakeT) * (1 - dogSmooth(1.6, 2.2, wakeT));
        const ang = (dogEar.userData.twitch_deg ?? 14) * DEG * env * (0.5 + 0.5 * Math.sin(wakeT * Math.PI * 2 * 3.2));
        dogEar.quaternion.copy(rest.get(dogEar.name).q).multiply(_q.setFromAxisAngle(AX.dogEar, ang));
      }
      if (tail && wakeT >= 0) {
        const thump = dogSmooth(1.1, 1.3, wakeT) * (1 - dogSmooth(2.9, 3.3, wakeT));
        tail.position.y += Math.max(0, Math.sin((wakeT - 1.1) * Math.PI * 2 * 1.4)) * 0.14 * thump;
      }
      // B-E-C-K-Y blocks wobble in order
      if (st.blockT >= 0) {
        st.blockT += dt;
        let alive = false;
        blocks.forEach((blk, i) => {
          const u = st.blockT - i * 0.08;
          const d = blk.userData;
          const a = u > 0 ? (d.wobble_deg ?? 14) * DEG * Math.exp(-u * (d.wobble_decay ?? 1.8)) * Math.sin(u * Math.PI * 2 * (d.wobble_hz ?? 2.5)) : 0;
          if (u < 3) alive = true;
          blk.quaternion.copy(rest.get(blk.name).q).multiply(_q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), a));
          blk.position.y = rest.get(blk.name).p.y + (u > 0 && u < 0.3 ? Math.sin(u / 0.3 * Math.PI) * 0.4 : 0);
        });
        if (!alive) st.blockT = -1;
      }
      // cuckoo pops out of the clock, wiggles, goes home
      const ck = anims.anim_cuckoo;
      if (ck && st.cuckooT >= 0) {
        st.cuckooT += dt;
        const u = st.cuckooT;
        const out = u < 0.25 ? u / 0.25 : u < 1.6 ? 1 : Math.max(0, 1 - (u - 1.6) / 0.3);
        ck.visible = out > 0.01;
        const dist = (ck.userData.pop_distance ?? 1.5) * (1 - Math.pow(1 - out, 3));
        ck.position.copy(rest.get(ck.name).p).addScaledVector(AX.cuckoo, dist - (ck.userData.pop_distance ?? 1.5));
        ck.quaternion.copy(rest.get(ck.name).q).multiply(_q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), u < 1.6 ? Math.sin(u * 18) * 0.12 : 0));
        if (u > 1.95) { st.cuckooT = -1; ck.visible = false; }
      }
      // neon: a steady buzz; a click makes it stutter
      if (neonMesh) {
        st.neonFlicker = Math.max(0, st.neonFlicker - dt);
        const flick = st.neonFlicker > 0 ? (Math.sin(t * 61) > 0.2 ? 1 : 0.15) : 0.96 + 0.04 * Math.sin(t * 13) * Math.sin(t * 3.1);
        neonMesh.material.opacity = flick;
      }
      // clock hands (redraw once per second)
      const now = new Date();
      const sec = now.getSeconds();
      if (clock && sec !== clock.last) {
        clock.last = sec;
        drawClock(now);
      }
    },
  };
  return api;
}
