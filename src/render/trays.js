// The Doggy Bag trays beside the board, where captured pieces land (World.bagPos lays them out).
// Each tray is a paperboard hot-dog boat: red-and-white checked, flared walls with a rolled rim and
// rounded corners, and a wax-paper liner (checks showing faintly through) with a "Doggy Bag" stamp.
// Built from code; one mesh + one material (one texture atlas) per tray. World calls makeTrays() once.
import * as THREE from 'three';

// floor (inner foot) half-extents and corner radius, in board units; the rim adds RIM_OUT all round
const A0 = 0.58;
const B0 = 3.94;
const RC = 0.16;
const FLOOR_Y = 0.03;
const WALL_H = 0.36;
const FLARE = 0.1; // outward lean of the walls over their height
const ROLL = 0.026; // rim roll radius
const RIM_OUT = FLARE + 2 * ROLL;

// texture atlas: rows [0, FLOOR_ROWS) = liner (u along the tray, v across), rows below = wall checks
const TW = 2048;
const TH = 1024;
const FLOOR_ROWS = 720;
const WALL_ROW0 = 760;
const WALL_ROW1 = 1016;
const CHECK = 0.075; // check size, board units
const WALL_REPEAT = 24 * CHECK; // perimeter length covered by one texture width (24 checks)

const RED = '#D23A2C';
const WHITE = '#FBF3E3';

/** Profile of the boat wall: [offset outward from the floor outline, height]; inner wall, rim roll, outer wall. */
function wallProfile() {
  const pts = [];
  const inner = 5;
  for (let i = 0; i <= inner; i++) {
    const t = i / inner;
    // a slight belly so the paper reads as folded board, not a sheared box
    pts.push([FLARE * t - 0.006 * Math.sin(t * Math.PI), FLOOR_Y + (WALL_H - FLOOR_Y) * t]);
  }
  const cx = FLARE + ROLL;
  for (let i = 1; i <= 8; i++) {
    const a = Math.PI - (i / 8) * Math.PI;
    pts.push([cx + ROLL * Math.cos(a), WALL_H + ROLL * 0.9 * Math.sin(a)]);
  }
  const outer = 4;
  for (let i = 1; i <= outer; i++) {
    const t = i / outer;
    pts.push([FLARE + 2 * ROLL - (FLARE - 0.02) * t, WALL_H * (1 - t)]);
  }
  return pts;
}

/** Point on the rounded-rectangle outline at segment index j (shared topology for every offset). */
function outline() {
  // per point: corner centre (cx, cz) and outward normal angle; straight runs interpolate between corners
  const out = [];
  const CS = 8; // segments per corner
  const SX = 4; // segments along each short side
  const SZ = 40; // segments along each long side
  const corners = [[A0 - RC, B0 - RC, 0], [-(A0 - RC), B0 - RC, Math.PI / 2], [-(A0 - RC), -(B0 - RC), Math.PI], [A0 - RC, -(B0 - RC), Math.PI * 1.5]];
  // walk: +x side going +z... corners in CCW order seen from above (x right, z down the screen)
  for (let c = 0; c < 4; c++) {
    const [cx, cz, a0] = corners[c];
    for (let i = 0; i < CS; i++) {
      const a = a0 + (i / CS) * Math.PI / 2;
      out.push({ cx, cz, nx: Math.cos(a), nz: Math.sin(a) });
    }
    const [nx2, nz2] = corners[(c + 1) % 4];
    const n = c % 2 === 0 ? SX : SZ;
    const an = a0 + Math.PI / 2;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      out.push({ cx: cx + (nx2 - cx) * t, cz: cz + (nz2 - cz) * t, nx: Math.cos(an), nz: Math.sin(an) });
    }
  }
  out.push(out[0]); // closed loop (duplicate for the UV seam)
  return out;
}

function trayGeometry() {
  const prof = wallProfile();
  const loop = outline();
  const K = loop.length;
  const pos = [];
  const uv = [];
  const idx = [];
  // arc length along the floor outline (for u), cumulative profile length (for v)
  const s = [0];
  for (let j = 1; j < K; j++) {
    const a = loop[j - 1], b = loop[j];
    s.push(s[j - 1] + Math.hypot(b.cx + b.nx * RC - a.cx - a.nx * RC, b.cz + b.nz * RC - a.cz - a.nz * RC));
  }
  const pl = [0];
  for (let i = 1; i < prof.length; i++) pl.push(pl[i - 1] + Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]));
  const PL = pl[pl.length - 1];
  const v0 = 1 - WALL_ROW1 / TH;
  const v1 = 1 - WALL_ROW0 / TH;
  for (let i = 0; i < prof.length; i++) {
    const [off, y] = prof[i];
    for (let j = 0; j < K; j++) {
      const L = loop[j];
      const r = RC + off;
      pos.push(L.cx + L.nx * r, y, L.cz + L.nz * r);
      uv.push(s[j] / WALL_REPEAT, v1 - (pl[i] / PL) * (v1 - v0));
    }
  }
  for (let i = 0; i < prof.length - 1; i++) for (let j = 0; j < K - 1; j++) {
    const a = i * K + j, b = a + 1, c = a + K, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const wall = new THREE.BufferGeometry();
  wall.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  wall.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  wall.setIndex(idx);
  wall.computeVertexNormals();

  // floor: a gently crinkled sheet (wax-paper liner) on a grid, slightly larger than the foot outline
  // (its corners tuck under the flared walls)
  const NX = 10, NZ = 64;
  const fp = [], fu = [], fi = [];
  for (let iz = 0; iz <= NZ; iz++) for (let ix = 0; ix <= NX; ix++) {
    const x = -A0 + (2 * A0 * ix) / NX;
    const z = -B0 + (2 * B0 * iz) / NZ;
    const edge = Math.min(1, Math.min(A0 - Math.abs(x), B0 - Math.abs(z)) / 0.12);
    const crinkle = 0.0028 * edge * (Math.sin(z * 9.1 + x * 4.3) * Math.sin(z * 3.7 - x * 11.2) + 0.5 * Math.sin(z * 17.3 + x * 7.9));
    fp.push(x, FLOOR_Y + 0.001 + crinkle, z);
    fu.push((z + B0) / (2 * B0), 1 - ((A0 - x) / (2 * A0)) * (FLOOR_ROWS / TH));
  }
  for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
    const a = iz * (NX + 1) + ix, b = a + 1, c = a + NX + 1, d = c + 1;
    fi.push(a, c, b, b, c, d);
  }
  const floor = new THREE.BufferGeometry();
  floor.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
  floor.setAttribute('uv', new THREE.Float32BufferAttribute(fu, 2));
  floor.setIndex(fi);
  floor.computeVertexNormals();

  // merge (both indexed, same attributes)
  const n0 = pos.length / 3;
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute([...pos, ...fp], 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute([...wall.attributes.normal.array, ...floor.attributes.normal.array], 3));
  merged.setAttribute('uv', new THREE.Float32BufferAttribute([...uv, ...fu], 2));
  merged.setIndex([...idx, ...fi.map((k) => k + n0)]);
  merged.computeBoundingSphere();
  wall.dispose();
  floor.dispose();
  return merged;
}

/** Paints the atlas: the wax-paper liner (with the stamp) and the checked wall strip. */
function paintAtlas(cv, font) {
  const g = cv.getContext('2d');
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, TW, TH);
  // ---- wall strip: checks, 24 across the width (tiles in u), rows sized to the same world check
  const wallRows = WALL_ROW1 - WALL_ROW0;
  const profLen = (() => { const p = wallProfile(); let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return L; })();
  const ch = (CHECK / profLen) * wallRows;
  const cw = TW / 24;
  g.fillStyle = WHITE;
  g.fillRect(0, FLOOR_ROWS, TW, TH - FLOOR_ROWS);
  g.fillStyle = RED;
  // the checks carry on through the padding rows so mip/anisotropic taps near the wall foot stay on-pattern
  for (let r = -Math.ceil((WALL_ROW0 - FLOOR_ROWS) / ch) - 1; r * ch < wallRows + ch * 2; r++) for (let c = 0; c < 24; c++) {
    if ((r + c) % 2 === 0) continue;
    g.fillRect(c * cw, WALL_ROW0 + r * ch, cw, ch);
  }
  // the rolled rim is plain red (a clean edge line round the boat), with a soft highlight along its crown
  {
    const p = wallProfile();
    const pl = [0];
    for (let i = 1; i < p.length; i++) pl.push(pl[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    const row = (i) => WALL_ROW0 + (pl[i] / profLen) * wallRows;
    const r0 = row(5), r1 = row(14);
    g.fillStyle = RED;
    g.fillRect(0, r0, TW, r1 - r0);
    const grd = g.createLinearGradient(0, r0, 0, r1);
    grd.addColorStop(0, 'rgba(120,20,10,0.25)');
    grd.addColorStop(0.45, 'rgba(255,190,170,0.28)');
    grd.addColorStop(1, 'rgba(120,20,10,0.2)');
    g.fillStyle = grd;
    g.fillRect(0, r0, TW, r1 - r0);
  }
  // fine paperboard tooth
  for (let i = 0; i < 2600; i++) {
    const x = Math.random() * TW, y = WALL_ROW0 + Math.random() * wallRows;
    g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(90,30,10,0.06)';
    g.fillRect(x, y, 2 + Math.random() * 3, 1.5);
  }

  // ---- liner region: world-unit transform (canvas x = along the tray from -z, canvas y = across from +x)
  const sx = TW / (2 * B0);
  const sy = FLOOR_ROWS / (2 * A0);
  const W = (fn) => { g.save(); g.setTransform(sx, 0, 0, sy, 0, 0); fn(); g.restore(); };
  // tray floor under the liner: the same checks
  W(() => {
    g.fillStyle = WHITE;
    g.fillRect(0, 0, 2 * B0, 2 * A0);
    g.fillStyle = RED;
    for (let i = 0; i * CHECK < 2 * B0; i++) for (let j = 0; j * CHECK < 2 * A0; j++) if ((i + j) % 2) g.fillRect(i * CHECK, j * CHECK, CHECK, CHECK);
  });
  // liner sheet with a wavy (deckled) edge, a soft shadow on the checks, semi-opaque so checks ghost through
  const IN_X = -0.03, IN_Z = -0.03;
  const sheet = () => {
    g.beginPath();
    const L = 2 * B0 - 2 * IN_Z, Wd = 2 * A0 - 2 * IN_X;
    const wob = (t, k) => 0.012 * Math.sin(t * k) + 0.006 * Math.sin(t * k * 2.7 + 1);
    const N = 160;
    for (let i = 0; i <= N; i++) { const t = i / N; g.lineTo(IN_Z + t * L, IN_X + wob(t * 40, 1.3)); }
    for (let i = 0; i <= 24; i++) { const t = i / 24; g.lineTo(IN_Z + L + wob(t * 9, 2.1), IN_X + t * Wd); }
    for (let i = N; i >= 0; i--) { const t = i / N; g.lineTo(IN_Z + t * L, IN_X + Wd + wob(t * 40, 1.7)); }
    for (let i = 24; i >= 0; i--) { const t = i / 24; g.lineTo(IN_Z + wob(t * 9, 2.5), IN_X + t * Wd); }
    g.closePath();
  };
  W(() => {
    g.save();
    g.shadowColor = 'rgba(80,25,10,0.35)';
    g.shadowBlur = 10;
    g.shadowOffsetY = 4;
    sheet();
    g.fillStyle = 'rgba(245,235,215,0.93)';
    g.fill();
    g.restore();
  });
  // crinkle highlights and creases on the sheet
  W(() => {
    sheet();
    g.clip();
    g.lineCap = 'round';
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 70; i++) {
      const x = rnd() * 2 * B0, y = rnd() * 2 * A0, a = rnd() * Math.PI, l = 0.15 + rnd() * 0.5;
      g.strokeStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.55)' : 'rgba(150,110,70,0.10)';
      g.lineWidth = 0.008 + rnd() * 0.01;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + (rnd() - 0.5) * 0.08, y + Math.sin(a) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
    }
    // two folds across the sheet (it came out of a stack)
    for (const fz of [2 * B0 * 0.36, 2 * B0 * 0.71]) {
      const grd = g.createLinearGradient(fz - 0.06, 0, fz + 0.06, 0);
      grd.addColorStop(0, 'rgba(140,100,60,0)');
      grd.addColorStop(0.45, 'rgba(140,100,60,0.12)');
      grd.addColorStop(0.55, 'rgba(255,255,255,0.5)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(fz - 0.06, 0, 0.12, 2 * A0);
    }
    // a few translucent grease spots
    for (const [x, y, r] of [[1.2, 0.35, 0.09], [1.32, 0.42, 0.04], [4.6, 0.8, 0.07], [6.9, 0.3, 0.06], [3.1, 0.75, 0.05]]) {
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, 'rgba(226,170,80,0.26)');
      grd.addColorStop(0.7, 'rgba(226,170,80,0.16)');
      grd.addColorStop(1, 'rgba(226,170,80,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.ellipse(x, y, r, r * 0.8, 0.5, 0, Math.PI * 2);
      g.fill();
    }
  });
  // round "Doggy Bag" ink stamp in the corner slot a full bag leaves empty (row 8, outer column: local
  // x +0.3, z -3.41 for both trays, see World.bagPos), so captured pieces never sit on the branding
  const cz = 0.54; // along, from local -z
  const cxw = A0 - 0.3; // across, from local +x
  const SS = 0.58; // stamp scale (radius about 0.24)
  const K = 100; // stamp and print drawn in px with 1 world unit = K px
  // deli-paper print: a faint repeating pattern of little hot dogs and BECKY'S wordmarks
  {
    const at = (X, Y, rot) => { g.setTransform(sx / K, 0, 0, sy / K, X * sx, Y * sy); g.rotate(-Math.PI / 2 + rot); };
    g.save();
    g.fillStyle = 'rgba(206,64,46,0.2)';
    g.strokeStyle = 'rgba(206,64,46,0.2)';
    g.font = `9px ${font}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const DZ = 0.36, DX = 0.29;
    for (let i = 0; i * DZ < 2 * B0 + DZ; i++) for (let j = 0; j * DX < 2 * A0 + DX; j++) {
      const X = i * DZ + (j % 2) * DZ * 0.5, Y = j * DX + 0.07;
      if (Math.hypot(X - cz, Y - cxw) < 0.36) continue; // keep the stamp clear
      at(X, Y, (j % 2 ? 0.25 : -0.25));
      if ((i + j) % 2) {
        g.fillText("BECKY'S", 0, 0);
      } else {
        g.lineWidth = 1.1;
        g.beginPath(); g.ellipse(0, 1.6, 7.5, 2.8, 0, 0, Math.PI * 2); g.stroke();
        g.beginPath(); g.ellipse(0, -0.3, 8.4, 1.9, 0, 0, Math.PI * 2); g.fill();
      }
    }
    g.restore();
  }
  g.save();
  g.setTransform((sx * SS) / K, 0, 0, (sy * SS) / K, cz * sx, cxw * sy);
  g.rotate(-Math.PI / 2);
  g.rotate(-0.12);
  const ink = 'rgba(196,46,34,0.9)';
  g.strokeStyle = ink;
  g.fillStyle = ink;
  g.lineWidth = 4.2;
  g.beginPath(); g.arc(0, 0, 42, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 1.8;
  g.beginPath(); g.arc(0, 0, 36.5, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(0, 0, 21.5, 0, Math.PI * 2); g.stroke();
  const arcText = (txt, r, size, top) => {
    g.font = `${size}px ${font}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const widths = [...txt].map((c) => g.measureText(c).width);
    const total = widths.reduce((a, b) => a + b, 0) + (txt.length - 1) * size * 0.08;
    let a = (top ? -Math.PI / 2 : Math.PI / 2) - (top ? 1 : -1) * (total / r) / 2;
    [...txt].forEach((c, i) => {
      const w = widths[i];
      const am = a + (top ? 1 : -1) * (w / 2) / r;
      g.save();
      g.rotate(am);
      g.translate(r, 0);
      g.rotate(top ? Math.PI / 2 : -Math.PI / 2);
      g.fillText(c, 0, 0);
      g.restore();
      a += (top ? 1 : -1) * (w + size * 0.08) / r;
    });
  };
  arcText('DOGGY BAG', 29, 12.5, true);
  arcText('TO GO', 29, 11, false);
  for (const sgn of [-1, 1]) { g.beginPath(); g.arc(sgn * 29, 0, 2, 0, Math.PI * 2); g.fill(); }
  // little hot dog in the middle: bun, frank, mustard squiggle (all one ink, like a rubber stamp)
  g.lineWidth = 2.2;
  g.beginPath(); g.ellipse(0, 3, 15, 5.5, 0, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.ellipse(0, -0.5, 16.5, 3.6, 0, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(253,248,236,0.95)';
  g.lineWidth = 1.1;
  g.beginPath();
  for (let i = 0; i <= 24; i++) { const x = -11 + i * (22 / 24); g.lineTo(x, -0.6 + Math.sin(i * 1.05) * 1.3); }
  g.stroke();
  // worn ink: knock random flecks out of the stamp
  g.globalCompositeOperation = 'destination-out';
  let seed = 3;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 260; i++) {
    const a = rnd() * Math.PI * 2, r = rnd() * 42;
    g.fillStyle = `rgba(0,0,0,${0.25 + rnd() * 0.5})`;
    g.beginPath(); g.arc(Math.cos(a) * r, Math.sin(a) * r, 0.3 + rnd() * 1.1, 0, Math.PI * 2); g.fill();
  }
  g.restore();
  // the knocked-out flecks must show the liner, not transparency: re-fill underneath
  g.save();
  g.globalCompositeOperation = 'destination-over';
  g.fillStyle = 'rgb(245,236,217)';
  g.fillRect(0, 0, TW, FLOOR_ROWS);
  g.restore();
}

/** Adds both trays to the scene. tableY: table-top height; trayX: |x| of each tray's centre line. */
export function makeTrays(scene, renderer, { tableY, trayX }) {
  const cv = document.createElement('canvas');
  cv.width = TW;
  cv.height = TH;
  const FONT = '"Luckiest Guy", "Fredoka", sans-serif';
  paintAtlas(cv, FONT);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  // the stamp lettering wants the display font; repaint once it has loaded
  document.fonts?.load?.('64px "Luckiest Guy"').then(() => { paintAtlas(cv, FONT); tex.needsUpdate = true; }).catch(() => {});
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0 });
  const geo = trayGeometry();
  for (const side of [1, -1]) {
    const m = new THREE.Mesh(geo, mat);
    m.name = side > 0 ? 'tray_mustard' : 'tray_ketchup';
    m.position.set(side * trayX, tableY, 0);
    // both trays fill from the end nearest the capturing player; turn the Ketchup one round so its
    // liner (and stamp) runs the same way
    if (side < 0) m.rotation.y = Math.PI;
    m.castShadow = true;
    m.receiveShadow = true;
    scene.add(m);
  }
}
