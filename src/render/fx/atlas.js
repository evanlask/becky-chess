// FX texture atlas: one 1024² canvas, 8×8 cells of 128 px, drawn from code.
// Channels are masks, not colours (the shader tints them per particle):
//   R = body (× particle colour)   G = highlight (white)   B = dark tone (outline / shade / 2nd tone)
//   A = coverage
// Mixed values blend linearly, e.g. rgb(190,0,65) is a body pixel pushed 25% towards the dark tone.
import * as THREE from 'three';

export const GRID = 8;
const C = 128;

export const CELL = {
  PUFF: 0, BLOB: 1, CRUMB_A: 2, CRUMB_B: 3, SESAME: 4, SPLAT_A: 5, SPLAT_B: 6, CONF_RECT: 7,
  CONF_SQUIGGLE: 8, CONF_DOG: 9, STAR: 10, DROP: 11, Z: 12, CAP: 13, RING: 14, BURST: 15,
  CHOMP: 16, /* 17 is the right half of CHOMP */ GLOW: 18, CONF_DOT: 19, SPLAT_C: 20, PUFF_B: 21, ROPE: 22, HEART: 23,
  WORDS: 24, // capture words, two cells each from here: 24, 26, 28 … (see createAtlas({ words }))
};
export const MAX_WORDS = 8;

const BODY = 'rgb(255,0,0)';
const HI = 'rgb(0,255,0)';
const DARK = 'rgb(0,0,255)';
const mix = (body, hi, dark) => `rgb(${body},${hi},${dark})`;

function rng(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function cellCtx(g, index, span = 1) {
  const x = (index % GRID) * C;
  const y = Math.floor(index / GRID) * C;
  g.save();
  g.beginPath();
  g.rect(x, y, C * span, C);
  g.clip();
  g.clearRect(x, y, C * span, C);
  g.translate(x, y);
  return g;
}

function blobPath(g, cx, cy, r, lumps, amp, rand, phase = 0) {
  const n = 28;
  g.beginPath();
  const amps = [];
  for (let k = 0; k < lumps; k++) amps.push(1 + (rand() * 2 - 1) * amp);
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2 + phase;
    const f = (i / n) * lumps;
    const k0 = Math.floor(f) % lumps;
    const k1 = (k0 + 1) % lumps;
    const u = f - Math.floor(f);
    const s = u * u * (3 - 2 * u);
    const rr = r * (amps[k0] * (1 - s) + amps[k1] * s);
    const px = cx + Math.cos(a) * rr;
    const py = cy + Math.sin(a) * rr;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
}

function circle(g, x, y, r) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
}

function ellipse(g, x, y, rx, ry, rot = 0) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
}

// ---------------------------------------------------------------- shapes
function drawPuff(g, seed) {
  const r = rng(seed);
  const lobes = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + r() * 0.6;
    const d = 18 + r() * 10;
    lobes.push([64 + Math.cos(a) * d, 66 + Math.sin(a) * d * 0.8, 22 + r() * 9]);
  }
  lobes.push([64, 62, 30]);
  // soft rim: concentric fills with low alpha make a gently feathered cartoon edge
  for (let k = 3; k >= 0; k--) {
    g.globalAlpha = k === 0 ? 1 : 0.22;
    g.fillStyle = mix(200, 0, 55);
    for (const [x, y, rr] of lobes) { circle(g, x, y, rr + k * 2.5); g.fill(); }
  }
  g.globalAlpha = 1;
  g.fillStyle = BODY;
  for (const [x, y, rr] of lobes) { circle(g, x - 3, y - 5, rr * 0.86); g.fill(); }
  g.fillStyle = mix(150, 105, 0);
  for (const [x, y, rr] of lobes.slice(0, 3)) { circle(g, x - 7, y - 10, rr * 0.4); g.fill(); }
}

function drawBlob(g) {
  g.fillStyle = mix(170, 0, 85);
  circle(g, 64, 64, 54); g.fill();
  g.fillStyle = BODY;
  circle(g, 60, 59, 48); g.fill();
  g.fillStyle = HI;
  ellipse(g, 46, 42, 17, 10, -0.6); g.fill();
  circle(g, 72, 34, 5); g.fill();
}

function drawCrumb(g, seed) {
  const r = rng(seed);
  blobPath(g, 64, 64, 44, 7, 0.28, r, r() * 6);
  g.lineWidth = 10;
  g.lineJoin = 'round';
  g.strokeStyle = mix(90, 0, 165);
  g.stroke();
  g.fillStyle = BODY;
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = mix(170, 0, 85);
  ellipse(g, 76, 84, 46, 30); g.fill();
  g.fillStyle = BODY;
  ellipse(g, 60, 56, 40, 32); g.fill();
  g.fillStyle = mix(110, 0, 145);
  for (let i = 0; i < 6; i++) { circle(g, 40 + r() * 50, 40 + r() * 50, 3 + r() * 3); g.fill(); }
  g.fillStyle = mix(60, 195, 0);
  ellipse(g, 50, 42, 15, 8, -0.5); g.fill();
  g.restore();
}

function drawSesame(g) {
  g.save();
  g.translate(64, 64);
  g.rotate(0.5);
  g.beginPath();
  g.moveTo(0, -50);
  g.bezierCurveTo(34, -30, 30, 40, 0, 48);
  g.bezierCurveTo(-30, 40, -34, -30, 0, -50);
  g.closePath();
  g.lineWidth = 7;
  g.strokeStyle = mix(100, 0, 155);
  g.stroke();
  g.fillStyle = BODY;
  g.fill();
  g.fillStyle = mix(40, 215, 0);
  ellipse(g, -8, -6, 6, 20, 0.1); g.fill();
  g.restore();
}

function drawSplat(g, seed) {
  const r = rng(seed);
  const parts = [];
  const lobes = 8 + Math.floor(r() * 3);
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * Math.PI * 2 + r() * 0.5;
    const d = 22 + r() * 10;
    parts.push([64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 12 + r() * 8]);
  }
  parts.push([64, 64, 30]);
  for (let i = 0; i < 6; i++) {
    const a = r() * Math.PI * 2;
    const d = 44 + r() * 10;
    parts.push([64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 3.5 + r() * 4.5]);
  }
  // dark rim
  g.fillStyle = mix(60, 0, 195);
  for (const [x, y, rr] of parts) { circle(g, x, y, rr + 4); g.fill(); }
  // bottom-right shade then body
  g.fillStyle = mix(190, 0, 65);
  for (const [x, y, rr] of parts) { circle(g, x, y, rr); g.fill(); }
  g.fillStyle = BODY;
  for (const [x, y, rr] of parts) { circle(g, x - rr * 0.12, y - rr * 0.14, rr * 0.88); g.fill(); }
  // glossy highlights
  g.fillStyle = HI;
  ellipse(g, 52, 50, 13, 7, -0.7); g.fill();
  circle(g, 68, 42, 3.5); g.fill();
  for (const [x, y, rr] of parts) {
    if (rr < 9 || rr > 22) continue;
    if (r() < 0.5) { ellipse(g, x - rr * 0.35, y - rr * 0.4, rr * 0.28, rr * 0.16, -0.7); g.fill(); }
  }
}

function roundRect(g, x, y, w, h, rr) {
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

function drawConfRect(g) {
  roundRect(g, 10, 10, 108, 108, 12);
  g.fillStyle = BODY;
  g.fill();
  g.fillStyle = mix(200, 55, 0);
  g.fillRect(10, 30, 108, 10);
}

function drawSquiggle(g) {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  for (let i = 0; i <= 40; i++) {
    const x = 16 + (i / 40) * 96;
    const y = 64 + Math.sin((i / 40) * Math.PI * 3) * 26;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.lineWidth = 26;
  g.strokeStyle = BODY;
  g.stroke();
}

function drawConfDog(g) {
  g.save();
  g.translate(64, 64);
  g.rotate(-0.35);
  // sausage (2nd tone) poking out both ends
  roundRect(g, -56, -14, 112, 26, 13);
  g.fillStyle = mix(70, 0, 185);
  g.fill();
  // bun
  roundRect(g, -44, -4, 88, 34, 16);
  g.fillStyle = BODY;
  g.fill();
  roundRect(g, -44, -30, 88, 18, 9);
  g.fill();
  // mustard zigzag
  g.beginPath();
  for (let i = 0; i <= 8; i++) g.lineTo(-38 + i * 9.5, i % 2 ? -11 : -4);
  g.lineWidth = 5;
  g.lineJoin = 'round';
  g.strokeStyle = HI;
  g.stroke();
  g.restore();
}

function drawStar(g) {
  g.save();
  g.translate(64, 64);
  g.beginPath();
  const pts = [[0, -60], [50, 0], [0, 60], [-50, 0]];
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i <= 4; i++) {
    const p = pts[i % 4];
    const mid = -Math.PI / 2 + (i - 0.5) * (Math.PI / 2);
    g.quadraticCurveTo(Math.cos(mid) * 9, Math.sin(mid) * 9, p[0], p[1]);
  }
  g.closePath();
  g.fillStyle = BODY;
  g.fill();
  g.fillStyle = mix(120, 135, 0);
  circle(g, 0, 0, 16); g.fill();
  g.fillStyle = HI;
  circle(g, 0, 0, 9); g.fill();
  g.restore();
}

function dropPath(g, s = 1) {
  g.beginPath();
  g.moveTo(64, 64 - 56 * s);
  g.bezierCurveTo(64 + 14 * s, 64 - 30 * s, 64 + 40 * s, 64 + 2 * s, 64 + 38 * s, 64 + 22 * s);
  g.arc(64, 64 + 22 * s, 38 * s, 0, Math.PI, false);
  g.bezierCurveTo(64 - 40 * s, 64 + 2 * s, 64 - 14 * s, 64 - 30 * s, 64, 64 - 56 * s);
  g.closePath();
}

function drawDrop(g) {
  dropPath(g, 0.98);
  g.lineWidth = 8;
  g.strokeStyle = mix(70, 0, 185);
  g.stroke();
  g.fillStyle = BODY;
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = mix(185, 0, 70);
  ellipse(g, 80, 96, 34, 28); g.fill();
  g.restore();
  g.fillStyle = HI;
  ellipse(g, 50, 74, 9, 15, 0.35); g.fill();
  circle(g, 56, 52, 4.5); g.fill();
}

function drawCap(g) {
  // mortarboard: skull cap (dark), flat diamond board (body), tassel (highlight)
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(34, 62);
  g.quadraticCurveTo(64, 110, 94, 62);
  g.lineTo(94, 78);
  g.quadraticCurveTo(64, 116, 34, 78);
  g.closePath();
  g.fillStyle = mix(80, 0, 175);
  g.fill();
  g.beginPath();
  g.moveTo(64, 26); g.lineTo(118, 52); g.lineTo(64, 78); g.lineTo(10, 52);
  g.closePath();
  g.lineWidth = 8;
  g.strokeStyle = DARK;
  g.stroke();
  g.fillStyle = BODY;
  g.fill();
  g.fillStyle = mix(170, 85, 0);
  g.beginPath();
  g.moveTo(64, 30); g.lineTo(104, 50); g.lineTo(64, 56); g.lineTo(24, 50);
  g.closePath();
  g.fill();
  g.strokeStyle = HI;
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(64, 52); g.quadraticCurveTo(96, 60, 100, 92);
  g.stroke();
  g.fillStyle = HI;
  ellipse(g, 100, 98, 7, 11); g.fill();
}

function drawRing(g) {
  circle(g, 64, 64, 50);
  g.lineWidth = 12;
  g.strokeStyle = BODY;
  g.stroke();
}

function drawBurst(g) {
  g.save();
  g.translate(64, 64);
  g.beginPath();
  const n = 13;
  const r = rng(7);
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2;
    const rr = i % 2 ? 34 + r() * 6 : 52 + r() * 8;
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr * 0.92;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.closePath();
  g.lineWidth = 9;
  g.lineJoin = 'round';
  g.strokeStyle = DARK;
  g.stroke();
  g.fillStyle = BODY;
  g.fill();
  g.fillStyle = mix(185, 70, 0);
  circle(g, -6, -8, 26); g.fill();
  g.restore();
}

function drawGlow(g) {
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 62);
  grd.addColorStop(0, 'rgba(255,0,0,1)');
  grd.addColorStop(0.35, 'rgba(255,0,0,0.45)');
  grd.addColorStop(1, 'rgba(255,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, C, C);
}

/** A tube cross-section: shading varies across x only, so overlapping stretched beads merge into one rope. */
function drawRope(g) {
  g.save();
  // Full height: stream segments are stretched end to end, so rounded cell ends read as a dashed highlight.
  g.beginPath();
  g.rect(14, 0, 100, C);
  g.clip();
  for (let x = 0; x < C; x++) {
    const u = (x - 64) / 50; // -1..1 across the tube
    const shade = Math.max(0, Math.min(1, (u - 0.1) * 0.9)); // darker on the right side
    const hi = Math.max(0, 1 - Math.abs(u + 0.38) / 0.16); // highlight streak on the left
    const b = Math.round(255 * (1 - shade) * (1 - hi));
    const d = Math.round(255 * shade * (1 - hi));
    const h = Math.round(255 * hi);
    g.fillStyle = `rgb(${b},${h},${d})`;
    g.fillRect(x, 0, 1, C);
  }
  g.restore();
}

function drawHeart(g) {
  g.save();
  g.translate(64, 66);
  g.rotate(-0.12);
  g.beginPath();
  g.moveTo(0, 44);
  g.bezierCurveTo(-52, 10, -50, -40, -22, -42);
  g.bezierCurveTo(-8, -43, 0, -30, 0, -20);
  g.bezierCurveTo(0, -30, 8, -43, 22, -42);
  g.bezierCurveTo(50, -40, 52, 10, 0, 44);
  g.closePath();
  g.lineWidth = 10;
  g.lineJoin = 'round';
  g.strokeStyle = DARK;
  g.stroke();
  g.fillStyle = BODY;
  g.fill();
  g.fillStyle = HI;
  ellipse(g, -24, -20, 9, 14, 0.6); g.fill();
  circle(g, -12, -34, 4); g.fill();
  g.restore();
}

function drawDot(g) {
  g.fillStyle = BODY;
  circle(g, 64, 64, 54); g.fill();
  g.fillStyle = mix(200, 55, 0);
  ellipse(g, 50, 46, 20, 12, -0.6); g.fill();
}

function drawText(g, text, w, size, font) {
  g.font = `${size}px ${font}`;
  // shrink long words to fit the cell (leaving room for the outline)
  const fit = (w - size * 0.36) / Math.max(1, g.measureText(text).width);
  if (fit < 1) {
    size = Math.floor(size * fit);
    g.font = `${size}px ${font}`;
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  const cx = w / 2;
  const cy = 68;
  g.fillStyle = BODY;
  g.fillText(text, cx, cy);
  // a glossy lighter cap on the upper part of each letter
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = mix(200, 55, 0);
  g.fillRect(0, 0, w, cy - size * 0.22);
  g.restore();
  // outline goes behind the fill
  g.save();
  g.globalCompositeOperation = 'destination-over';
  g.lineWidth = size * 0.26;
  g.strokeStyle = DARK;
  g.strokeText(text, cx, cy);
  g.restore();
}

/** Builds the atlas. Returns { texture, ready } where ready resolves once text cells use the real font. */
export function createAtlas({ words = ['CHOMP!'] } = {}) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = C * GRID;
  const g = cv.getContext('2d');
  const shapes = [
    [CELL.PUFF, (c) => drawPuff(c, 11)],
    [CELL.PUFF_B, (c) => drawPuff(c, 29)],
    [CELL.BLOB, drawBlob],
    [CELL.CRUMB_A, (c) => drawCrumb(c, 5)],
    [CELL.CRUMB_B, (c) => drawCrumb(c, 23)],
    [CELL.SESAME, drawSesame],
    [CELL.SPLAT_A, (c) => drawSplat(c, 3)],
    [CELL.SPLAT_B, (c) => drawSplat(c, 17)],
    [CELL.SPLAT_C, (c) => drawSplat(c, 41)],
    [CELL.CONF_RECT, drawConfRect],
    [CELL.CONF_SQUIGGLE, drawSquiggle],
    [CELL.CONF_DOG, drawConfDog],
    [CELL.STAR, drawStar],
    [CELL.DROP, drawDrop],
    [CELL.CAP, drawCap],
    [CELL.RING, drawRing],
    [CELL.BURST, drawBurst],
    [CELL.GLOW, drawGlow],
    [CELL.CONF_DOT, drawDot],
    [CELL.ROPE, drawRope],
    [CELL.HEART, drawHeart],
  ];
  for (const [idx, fn] of shapes) {
    cellCtx(g, idx);
    fn(g);
    g.restore();
  }
  const texture = new THREE.CanvasTexture(cv);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  texture.name = 'fx_atlas';

  const drawTextCells = (font) => {
    cellCtx(g, CELL.Z);
    drawText(g, 'Z', C, 104, font);
    g.restore();
    cellCtx(g, CELL.CHOMP, 2);
    drawText(g, 'CHOMP!', C * 2, 74, font);
    g.restore();
    words.slice(0, MAX_WORDS).forEach((w, i) => {
      cellCtx(g, CELL.WORDS + i * 2, 2);
      drawText(g, w, C * 2, 74, font);
      g.restore();
    });
    texture.needsUpdate = true;
  };
  drawTextCells('"Luckiest Guy", "Arial Black", sans-serif');
  const ready = (document.fonts?.load?.('64px "Luckiest Guy"') ?? Promise.resolve())
    .then(() => drawTextCells('"Luckiest Guy", "Arial Black", sans-serif'))
    .catch(() => {});
  return { texture, canvas: cv, ready };
}
