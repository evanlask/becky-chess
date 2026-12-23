// Trailer motion graphics: a full-window 2D canvas drawn on top of the game, driven by the virtual
// clock (global trailer time in seconds). Injected into the capture page; uses the game's own fonts
// (Luckiest Guy, Fredoka, Pacifico are embedded in the build) and palette.
//
//   __MG.load(elements)   elements: [{ kind, t0, t1, ...props }] in global seconds
//   __MG.draw(t)          paint every element live at t
//
// Positions are normalized (0..1 of the frame); sizes are design px at 1080 short side (U), so the
// same element list lays out on 16:9 or 9:16.
(() => {
  if (window.__MG) return;
  const C = {
    mustard: '#f2b705', mustardDeep: '#d99a00', ketchup: '#d7261e', ketchupDeep: '#a8150f',
    cream: '#fff6e5', ink: '#3b2414', charcoal: '#2b2522', bun: '#e9a65b', bunLight: '#f6d6a3', relish: '#8fd14f',
  };
  const F = { display: '"Luckiest Guy"', ui: 'Fredoka', script: 'Pacifico' };
  let cv, g, W = 0, H = 0, U = 1, els = [];
  const imgs = {}; // live images for `device` elements, fed per frame by the renderer

  function ensure() {
    if (!cv) {
      cv = document.createElement('canvas');
      cv.id = 'trailer-mg';
      Object.assign(cv.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', zIndex: 2147483647, pointerEvents: 'none' });
      document.documentElement.appendChild(cv);
      g = cv.getContext('2d');
    }
    const w = window.innerWidth, h = window.innerHeight;
    if (w !== W || h !== H) { W = cv.width = w; H = cv.height = h; U = Math.min(W, H) / 1080; }
  }

  // ------------------------------------------------------------ easing + springs
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, u) => a + (b - a) * u;
  const smooth = (u) => { u = clamp(u); return u * u * (3 - 2 * u); };
  const outCubic = (u) => 1 - Math.pow(1 - clamp(u), 3);
  const inCubic = (u) => Math.pow(clamp(u), 3);
  const inBack = (u, s = 1.9) => { u = clamp(u); return u * u * ((s + 1) * u - s); };
  /** 0 -> 1 with a springy overshoot; τ in seconds. */
  const spring = (τ, w = 15, z = 5.5) => (τ <= 0 ? 0 : 1 - Math.exp(-z * τ) * Math.cos(w * τ));
  /** squash/stretch amount that rides the spring (positive = wide and short). */
  const wobble = (τ, w = 15, z = 5.5, amp = 0.32) => (τ <= 0 ? 0 : Math.exp(-z * τ) * Math.sin(w * τ) * amp);
  /** drop from above with a landing squash. Returns { y (0 = rest, 1 = one height up), sx, sy }. */
  function drop(τ, w = 13, z = 5) {
    if (τ <= 0) return { y: 1, sx: 1, sy: 1, a: 0 };
    const y = Math.exp(-z * τ) * Math.cos(w * τ);
    const e = 1 / 240;
    const v = (Math.exp(-z * (τ + e)) * Math.cos(w * (τ + e)) - y) / e; // per second, in heights
    const tl = Math.PI / (2 * w);
    const land = Math.exp(-Math.pow((τ - tl * 1.05) / 0.06, 2)) * 0.34;
    const st = clamp(Math.abs(v) / 18, 0, 0.32);
    const sy = Math.max(0.55, 1 + st - land);
    return { y, sx: 1 / Math.sqrt(sy) * (1 + land * 0.4), sy, a: clamp(τ / 0.05) };
  }
  /** exit: a little anticipation grow, then shrink away. */
  const exitScale = (u) => (u <= 0 ? 1 : 1 + 0.12 * Math.sin(clamp(u / 0.35) * Math.PI) * (u < 0.35 ? 1 : 0) - inBack(clamp((u - 0.1) / 0.9), 1.4) * (u > 0.1 ? 1 : 0));

  // ------------------------------------------------------------ drawing helpers
  const font = (fam, px, weight = '') => `${weight ? weight + ' ' : ''}${px}px ${F[fam] || fam}`;
  function rrect(x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  /** Text the way the game's logo does it: ink stroke, then stacked hard shadows (colour, then ink). */
  function logoText(text, x, y, { fam = 'display', px = 120, fill = C.ketchup, stroke = C.ink, sw = 0.06, shadow = [C.mustard, C.ink], depth = 0.055, align = 'center', base = 'alphabetic', tracking = 0 } = {}) {
    g.font = font(fam, px);
    g.textAlign = align;
    g.textBaseline = base;
    g.lineJoin = 'round';
    g.miterLimit = 2;
    if ('letterSpacing' in g) g.letterSpacing = `${tracking * px}px`;
    const d = depth * px;
    if (shadow) {
      for (let k = shadow.length; k >= 1; k--) {
        const off = d * (k / shadow.length) * (k === shadow.length ? 1.0 : 1);
        g.fillStyle = shadow[k - 1];
        g.strokeStyle = shadow[k - 1];
        g.lineWidth = px * sw * 2;
        const oy = k === shadow.length ? d * 1.5 : d;
        g.strokeText(text, x, y + oy);
        g.fillText(text, x, y + oy);
      }
    }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = px * sw * 2; g.strokeText(text, x, y); }
    g.fillStyle = fill;
    g.fillText(text, x, y);
    if ('letterSpacing' in g) g.letterSpacing = '0px';
  }
  /** Letters drop in one by one with squash and stretch. Returns the total width. */
  function bouncyLine(text, cx, by, px, τ, opts = {}) {
    const { stagger = 0.045, fam = 'display', height = 1.4 } = opts;
    g.font = font(fam, px);
    if ('letterSpacing' in g) g.letterSpacing = '0px';
    const chars = [...text];
    const ws = chars.map((ch) => g.measureText(ch).width);
    const track = (opts.tracking ?? 0.02) * px;
    const total = ws.reduce((a, b) => a + b, 0) + track * (chars.length - 1);
    let x = cx - total / 2;
    chars.forEach((ch, i) => {
      const w = ws[i];
      if (ch.trim()) {
        const d = drop(τ - i * stagger);
        if (d.a > 0) {
          g.save();
          g.globalAlpha *= d.a;
          g.translate(x + w / 2, by - d.y * px * height);
          g.scale(d.sx, d.sy);
          g.rotate(((i % 2 ? 1 : -1) * 0.04) * (1 - clamp((τ - i * stagger) / 0.4)));
          logoText(ch, 0, 0, { ...opts, px, align: 'center' });
          g.restore();
        }
      }
      x += w + track;
    });
    return total;
  }
  function sunburst(cx, cy, r, rays, rot, c1, c2) {
    g.fillStyle = c1;
    g.fillRect(0, 0, W, H);
    g.fillStyle = c2;
    const step = (Math.PI * 2) / rays;
    g.beginPath();
    for (let i = 0; i < rays; i += 2) {
      const a = rot + i * step;
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      g.lineTo(cx + Math.cos(a + step) * r, cy + Math.sin(a + step) * r);
      g.closePath();
    }
    g.fill();
  }
  function halftone(color, alpha, fromEdge = true, spacing = 26) {
    g.save();
    g.fillStyle = color;
    g.globalAlpha *= alpha;
    const s = spacing * U;
    const R = Math.hypot(W, H) / 2;
    for (let y = 0, row = 0; y < H + s; y += s * 0.866, row++) {
      for (let x = (row % 2) * s / 2; x < W + s; x += s) {
        const d = Math.hypot(x - W / 2, y - H / 2) / R;
        const k = fromEdge ? clamp((d - 0.45) / 0.55) : clamp(1 - d);
        if (k <= 0.02) continue;
        g.beginPath();
        g.arc(x, y, s * 0.42 * k, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.restore();
  }
  /** A little cartoon hot dog (bun, frank, mustard zigzag), centred at x,y, `w` wide. */
  function hotdog(x, y, w, rot = 0, squash = 0) {
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.scale(1 + squash, 1 - squash);
    const h = w * 0.36, lw = w * 0.035;
    g.lineWidth = lw;
    g.strokeStyle = C.ink;
    g.lineJoin = 'round';
    // back bun
    rrect(-w * 0.46, -h * 0.55, w * 0.92, h * 0.9, h * 0.45);
    g.fillStyle = C.bun; g.fill(); g.stroke();
    // frank
    rrect(-w * 0.52, -h * 0.42, w * 1.04, h * 0.52, h * 0.26);
    g.fillStyle = C.ketchup; g.fill(); g.stroke();
    // mustard zigzag
    g.beginPath();
    for (let i = 0; i <= 8; i++) {
      const px = -w * 0.38 + (i / 8) * w * 0.76;
      const py = -h * 0.16 + (i % 2 ? -1 : 1) * h * 0.09;
      i ? g.lineTo(px, py) : g.moveTo(px, py);
    }
    g.strokeStyle = C.mustard; g.lineWidth = lw * 1.6; g.lineCap = 'round'; g.stroke();
    // front bun
    g.beginPath();
    g.moveTo(-w * 0.47, -h * 0.02);
    g.quadraticCurveTo(0, h * 0.25, w * 0.47, -h * 0.02);
    g.quadraticCurveTo(w * 0.5, h * 0.42, 0, h * 0.44);
    g.quadraticCurveTo(-w * 0.5, h * 0.42, -w * 0.47, -h * 0.02);
    g.closePath();
    g.fillStyle = C.bunLight; g.strokeStyle = C.ink; g.lineWidth = lw; g.fill(); g.stroke();
    g.restore();
  }
  function star(cx, cy, r0, r1, n, rot) {
    g.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = rot + (i * Math.PI) / n;
      const r = i % 2 ? r0 : r1;
      i ? g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r) : g.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    g.closePath();
  }
  function ribbon(cx, cy, w, h, color) {
    const n = h * 0.42;
    g.beginPath();
    g.moveTo(cx - w / 2, cy - h / 2);
    g.lineTo(cx + w / 2, cy - h / 2);
    g.lineTo(cx + w / 2 - n, cy);
    g.lineTo(cx + w / 2, cy + h / 2);
    g.lineTo(cx - w / 2, cy + h / 2);
    g.lineTo(cx - w / 2 + n, cy);
    g.closePath();
    g.fillStyle = color;
    g.fill();
  }

  // ------------------------------------------------------------ elements
  const K = {};

  /** Full-frame title card: sunburst + halftone, a script kicker and bouncy display lines. */
  K.card = (e, τ, u) => {
    const bg = e.bg || 'mustard';
    const pal = { mustard: [C.mustard, '#f7c63a', C.ketchup], ketchup: [C.ketchup, '#e23b2f', C.mustard], cream: [C.cream, '#fdebc4', C.ketchup] }[bg];
    sunburst(W / 2, H * 0.55, Math.hypot(W, H), 28, τ * 0.25 + (e.rot0 || 0), pal[0], pal[1]);
    halftone(bg === 'ketchup' ? C.ketchupDeep : C.mustardDeep, 0.5);
    const cy = H * (e.y ?? 0.5);
    const lines = e.lines || [];
    let y = cy - ((lines.length - 1) * (e.lead ?? 150) * U) / 2;
    lines.forEach((L, i) => {
      const px = (L.px || 150) * U;
      const lt = τ - (L.at ?? i * 0.25);
      if (L.fam === 'script') {
        const p = spring(lt, 12, 6), wb = wobble(lt, 12, 6);
        if (p > 0.01) {
          g.save();
          g.translate(W / 2, y);
          g.rotate(L.tilt ?? -0.05);
          g.scale(p * (1 + wb), p * (1 - wb));
          logoText(L.text, 0, 0, { fam: 'script', px, fill: L.fill || C.ink, stroke: L.stroke ?? C.cream, sw: 0.05, shadow: null, base: 'middle' });
          g.restore();
        }
      } else {
        g.save();
        g.translate(W / 2, y + px * 0.36);
        g.rotate(L.tilt ?? -0.04);
        bouncyLine(L.text, 0, 0, px, lt, { stagger: L.stagger ?? 0.03, height: 0.75, fill: L.fill || (bg === 'ketchup' ? C.mustard : C.ketchup), shadow: L.shadow || [bg === 'ketchup' ? C.ketchupDeep : C.cream, C.ink], tracking: 0.03 });
        g.restore();
      }
      y += (L.lead ?? e.lead ?? 150) * U;
    });
    if (e.dogs) {
      for (const [i, d] of e.dogs.entries()) {
        const lt = τ - (d.at ?? 0.5 + i * 0.1);
        const p = spring(lt, 11, 5);
        if (p <= 0) continue;
        hotdog(W * d.x, H * d.y + Math.sin(τ * 5 + i) * 6 * U, d.w * U * p, (d.rot || 0) + Math.sin(τ * 3 + i * 2) * 0.08, wobble(lt, 11, 5, 0.3));
      }
    }
  };

  /** A ticket-style feature callout that springs in from a side. */
  K.callout = (e, τ, u, dur) => {
    const side = e.side || 'left';
    const px = (e.px || 84) * U;
    const subPx = (e.subPx || 38) * U;
    g.font = font('display', px);
    const tw = g.measureText(e.title).width * 1.04;
    g.font = font('ui', subPx, 600);
    const sw = e.sub ? g.measureText(e.sub).width : 0;
    const pad = 34 * U;
    const w = Math.max(tw, sw) + pad * 2;
    const h = px * 1.05 + (e.sub ? subPx * 1.5 : 0) + pad * 1.25;
    const ax = W * (e.x ?? (side === 'left' ? 0.06 : 0.94));
    const ay = H * (e.y ?? 0.76);
    const x0 = side === 'left' ? ax : ax - w;
    // in: slide from the edge on a spring; out: anticipation then shrink back
    const pin = spring(τ, 13, 6.5);
    const off = (1 - pin) * (side === 'left' ? -(x0 + w + 40) : W - x0 + 40);
    const outU = clamp((τ - (dur - 0.32)) / 0.32);
    const s = exitScale(outU);
    if (s <= 0.01) return;
    const wb = wobble(τ - 0.05, 16, 7, 0.22);
    const tilt = (e.tilt ?? (side === 'left' ? -0.035 : 0.035)) + wobble(τ, 9, 4, 0.08);
    g.save();
    g.translate(x0 + w / 2 + off, ay);
    g.rotate(tilt);
    g.scale(s * (1 - wb * 0.6), s * (1 + wb * 0.6));
    const color = e.color === 'mustard' ? C.mustard : C.ketchup;
    // hard drop shadow + card
    rrect(-w / 2 + 10 * U, -h / 2 + 12 * U, w, h, 26 * U);
    g.fillStyle = C.ink; g.fill();
    rrect(-w / 2, -h / 2, w, h, 26 * U);
    g.fillStyle = C.cream; g.fill();
    g.save();
    g.clip();
    g.fillStyle = color;
    g.fillRect(-w / 2, -h / 2, w, 22 * U);
    // ticket perforation dots along the band
    g.fillStyle = C.cream;
    for (let x = -w / 2 + 18 * U; x < w / 2; x += 28 * U) { g.beginPath(); g.arc(x, -h / 2 + 22 * U, 5 * U, 0, Math.PI * 2); g.fill(); }
    g.restore();
    rrect(-w / 2, -h / 2, w, h, 26 * U);
    g.lineWidth = 6 * U; g.strokeStyle = C.ink; g.stroke();
    // title: letters drop in a beat after the card lands
    const ty = -h / 2 + pad * 0.85 + px * 0.86 + 12 * U;
    bouncyLine(e.title, 0, ty, px, τ - 0.18, { fill: color, shadow: [e.color === 'mustard' ? C.ketchup : C.mustard, C.ink], sw: 0.05, depth: 0.045, stagger: 0.03, height: 0.9 });
    if (e.sub) {
      const st = clamp((τ - 0.45) / 0.25);
      g.globalAlpha *= st;
      g.font = font('ui', subPx, 600);
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      g.fillStyle = C.ink;
      g.fillText(e.sub, 0, ty + subPx * 1.45 + (1 - outCubic(st)) * 14 * U);
    }
    g.restore();
  };

  /** Condiment wipe: a mustard band then a ketchup band (zigzag edges) sweep across. The frame is
   *  fully covered (by mustard) from mid - 0.07 s to mid + 0.07 s: put the cut at e.mid. */
  K.wipe = (e, τ, u, dur) => {
    const mid = e.mid ?? dur / 2;
    const tilt = H * 0.32, amp = 20 * U, zig = 36 * U, m = amp + 24 * U;
    const E0 = -tilt - m, E1 = W + m;
    const ease = (x) => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
    const bands = [
      { c: e.c1 || C.mustard, cin: -0.07, cout: 0.07 },
      { c: e.c2 || C.ketchup, cin: 0, cout: 0 },
    ];
    g.save();
    if ((e.dir ?? 1) < 0) { g.translate(W, 0); g.scale(-1, 1); }
    const edgeX = (E, y) => E + (1 - y / H) * tilt;
    let seam = null;
    for (const bd of bands) {
      const a = (τ - bd.cin) / (mid + bd.cin * 0);
      const b = (τ - mid - bd.cout) / (dur - mid);
      if (a <= 0 || b >= 1) continue;
      const EL = lerp(E0, E1, ease(a));
      const ET = lerp(E0, E1, ease(b));
      if (bd.cin === 0) seam = a < 1 ? EL : ET;
      g.beginPath();
      let k = 0;
      for (let y = -zig; y <= H + zig; y += zig, k++) { const x = edgeX(EL, y) + (k % 2 ? amp : -amp); k ? g.lineTo(x, y) : g.moveTo(x, y); }
      for (let y = H + zig; y >= -zig; y -= zig, k++) g.lineTo(edgeX(ET, y) + (k % 2 ? amp : -amp), y);
      g.closePath();
      g.fillStyle = bd.c;
      g.fill();
      g.lineWidth = 8 * U; g.strokeStyle = C.ink; g.stroke();
    }
    // a hot dog surfing the ketchup seam
    if (e.dog !== false && seam !== null) {
      const x = edgeX(seam, H * 0.5) + (τ < mid ? -120 : 120) * U;
      if (x > -300 * U && x < W + 300 * U) hotdog(x, H * 0.5, 320 * U, (τ < mid ? -0.2 : 0.2) + Math.sin(τ * 18) * 0.05, Math.sin(τ * 24) * 0.07);
    }
    g.restore();
  };

  /** Starburst sticker with a word or two, spun in. */
  K.sticker = (e, τ, u, dur) => {
    const p = spring(τ, 12, 5);
    const outU = clamp((τ - (dur - 0.25)) / 0.25);
    const s = p * exitScale(outU);
    if (s <= 0.01) return;
    const r = (e.r || 130) * U;
    g.save();
    g.translate(W * e.x, H * e.y);
    g.rotate((e.rot ?? 0.2) + (1 - p) * -1.2 + Math.sin(τ * 2) * 0.03);
    g.scale(s, s);
    star(6 * U, 9 * U, r * 0.8, r, 14, τ * 0.4);
    g.fillStyle = C.ink; g.fill();
    star(0, 0, r * 0.8, r, 14, τ * 0.4);
    g.fillStyle = e.color === 'ketchup' ? C.ketchup : C.mustard; g.fill();
    g.lineWidth = 5 * U; g.strokeStyle = C.ink; g.stroke();
    const lines = String(e.text).split('\n');
    const px = (e.px || 54) * U;
    lines.forEach((L, i) => logoText(L, 0, (i - (lines.length - 1) / 2) * px * 0.95 + px * 0.36, { px, fill: e.color === 'ketchup' ? C.cream : C.ketchup, shadow: [C.ink], depth: 0.05, sw: 0.06 }));
    g.restore();
  };

  /** End card: logo, tagline ribbon, call to action, URL placeholder. */
  K.endcard = (e, τ, u, dur) => {
    sunburst(W / 2, H * 0.42, Math.hypot(W, H), 32, τ * 0.18, C.cream, '#fdeccb');
    halftone(C.bunLight, 0.55);
    // bottom checker strip (the Doggy Bag tray pattern)
    const cs = 34 * U;
    for (let row = 0; row < 2; row++) for (let x = 0, k = 0; x < W + cs; x += cs, k++) {
      g.fillStyle = (k + row) % 2 ? C.ketchup : C.cream;
      g.fillRect(x - ((τ * 60 * U) % (cs * 2)), H - cs * (2 - row), cs, cs);
    }
    g.fillStyle = C.ink; g.fillRect(0, H - cs * 2 - 5 * U, W, 5 * U);
    const cx = W / 2;
    const ly = H * (e.y ?? 0.36);
    g.save();
    g.translate(cx, ly);
    g.rotate(-0.07);
    const px = 190 * U;
    bouncyLine('BECKY', -px * 0.25, -px * 0.08, px, τ - 0.05, { fill: C.ketchup, shadow: [C.mustard, C.ink], tracking: 0.03, stagger: 0.05, sw: 0.045 });
    bouncyLine('CHESS', px * 0.42, px * 0.82, px, τ - 0.32, { fill: C.mustard, shadow: [C.ketchup, C.ink], tracking: 0.03, stagger: 0.05, sw: 0.045 });
    g.restore();
    // tagline ribbon
    const rt = τ - 0.95;
    const rp = spring(rt, 13, 6);
    if (rp > 0.01) {
      const tpx = 62 * U;
      g.font = font('script', tpx);
      const tw = g.measureText(e.tagline).width + 110 * U;
      const ry = H * 0.615;
      g.save();
      g.translate(cx, ry);
      g.rotate(-0.035);
      g.scale(rp * (1 + wobble(rt, 13, 6)), rp * (1 - wobble(rt, 13, 6)));
      ribbon(6 * U, 8 * U, tw, tpx * 1.55, C.ink);
      ribbon(0, 0, tw, tpx * 1.55, C.mustard);
      g.lineWidth = 5 * U; g.strokeStyle = C.ink; g.stroke();
      logoText(e.tagline, 0, tpx * 0.02, { fam: 'script', px: tpx, fill: C.ink, stroke: null, shadow: null, base: 'middle' });
      g.restore();
    }
    // call to action button + URL
    const bt = τ - 1.45;
    const bp = spring(bt, 14, 6);
    if (bp > 0.01) {
      const bpx = 64 * U;
      g.font = font('display', bpx);
      const bw = g.measureText(e.cta).width + 120 * U, bh = bpx * 1.6;
      const by = H * 0.775;
      const pulse = 1 + Math.max(0, Math.sin((τ - 2) * 4.2)) * 0.035 * (τ > 2 ? 1 : 0);
      g.save();
      g.translate(cx, by);
      g.scale(bp * pulse * (1 - wobble(bt, 14, 6)), bp * pulse * (1 + wobble(bt, 14, 6)));
      rrect(-bw / 2, -bh / 2 + 9 * U, bw, bh, bh / 2);
      g.fillStyle = C.ink; g.fill();
      rrect(-bw / 2, -bh / 2, bw, bh, bh / 2);
      g.fillStyle = C.ketchup; g.fill();
      g.lineWidth = 6 * U; g.strokeStyle = C.ink; g.stroke();
      logoText(e.cta, 0, bpx * 0.38, { px: bpx, fill: C.cream, shadow: null, sw: 0.05 });
      g.restore();
      const ut = clamp((τ - 1.8) / 0.3);
      if (ut > 0 && e.url) { // optional link line under the button
        g.save();
        g.globalAlpha = ut;
        g.font = font('ui', 40 * U, 600);
        g.textAlign = 'center';
        g.fillStyle = C.ink;
        g.fillText(e.url, cx, by + bh * 0.5 + 66 * U + (1 - outCubic(ut)) * 16 * U);
        g.restore();
      }
    }
    // a couple of hot dogs bouncing in the corners
    for (const [i, d] of [[0.12, 0.3, 0.35], [0.88, 0.26, -0.3], [0.1, 0.78, -0.2], [0.9, 0.74, 0.25]].entries()) {
      const lt = τ - 0.6 - i * 0.12;
      const p = spring(lt, 10, 4.5);
      if (p <= 0) continue;
      const hop = Math.abs(Math.sin(τ * 4.2 + i * 1.3));
      hotdog(W * d[0], H * d[1] - hop * 26 * U, 230 * U * p, d[2], (1 - hop) * 0.12 - 0.04);
    }
    if (e.fade) {
      const f = clamp((τ - (dur - e.fade)) / e.fade);
      if (f > 0) { g.fillStyle = `rgba(43,37,34,${f})`; g.fillRect(0, 0, W, H); }
    }
  };

  /** Small corner label (e.g. "Real gameplay"). */
  K.chip = (e, τ, u, dur) => {
    const a = clamp(τ / 0.25) * (1 - clamp((τ - (dur - 0.25)) / 0.25));
    if (a <= 0) return;
    const px = (e.px || 26) * U;
    g.save();
    g.globalAlpha = a * 0.92;
    g.font = font('ui', px, 600);
    const w = g.measureText(e.text).width + 36 * U, h = px * 1.6;
    const x = e.side === 'right' ? W - w - 34 * U : 34 * U, y = H * (e.y ?? 0.06);
    rrect(x, y, w, h, h / 2);
    g.fillStyle = C.cream; g.fill();
    g.lineWidth = 3 * U; g.strokeStyle = C.ink; g.stroke();
    g.fillStyle = C.ink; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText(e.text, x + 18 * U, y + h / 2 + 1);
    g.restore();
  };

  /** A big centred stamp (e.g. the tagline) that slams in over footage. */
  K.stamp = (e, τ, u, dur) => {
    const p = spring(τ, 16, 6.5);
    const outU = clamp((τ - (dur - 0.3)) / 0.3);
    const s = (e.from ?? 2.2) - ((e.from ?? 2.2) - 1) * p;
    const a = clamp(τ / 0.08) * (1 - outU);
    if (a <= 0) return;
    const px = (e.px || 130) * U;
    g.save();
    g.globalAlpha = a;
    g.translate(W * (e.x ?? 0.5), H * (e.y ?? 0.5));
    g.rotate(e.tilt ?? -0.06);
    const wb = wobble(τ - 0.1, 16, 6, 0.25);
    g.scale(s * (1 + wb), s * (1 - wb));
    logoText(e.text, 0, px * 0.36, { fam: e.fam || 'display', px, fill: e.fill || C.mustard, shadow: e.fam === 'script' ? [C.ink] : [C.ketchup, C.ink], sw: 0.05 });
    g.restore();
  };

  /** Flash frame (white-ish pop on a beat). */
  K.flash = (e, τ, u, dur) => {
    const a = (1 - clamp(τ / dur)) * (e.alpha ?? 0.6);
    g.fillStyle = `rgba(255,246,229,${a})`;
    g.fillRect(0, 0, W, H);
  };

  /** Letterbox bars that ease in (cinematic moments). */
  K.bars = (e, τ, u, dur) => {
    const k = smooth(τ / 0.4) * (1 - smooth((τ - (dur - 0.4)) / 0.4));
    const h = (e.h ?? 0.085) * H * k;
    g.fillStyle = C.charcoal;
    g.fillRect(0, 0, W, h);
    g.fillRect(0, H - h, W, h);
  };

  /** A cartoon white glove (the pieces wear these): a round fist with the index finger out, fingertip
   *  at 0,0 and the hand trailing back along -x. `s` is the glove length in px. Flat white with the
   *  comic UI's ink outline; `shade` draws the whole silhouette in one colour (for the drop shadow). */
  function glove(s, shade) {
    const lw = s * 0.032;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.lineWidth = lw;
    g.strokeStyle = shade || C.ink;
    const part = (x, y, w, h, r) => { rrect(s * x, s * y, s * w, s * h, s * r); g.fillStyle = shade || '#ffffff'; g.fill(); if (!shade) g.stroke(); };
    // flared cuff, with a rolled band
    part(-1.0, -0.25, 0.3, 0.54, 0.08);
    if (!shade) { g.beginPath(); g.moveTo(-s * 0.9, -s * 0.22); g.lineTo(-s * 0.9, s * 0.26); g.stroke(); }
    // fist
    part(-0.8, -0.2, 0.46, 0.44, 0.17);
    // curled fingers, knuckles out in front
    for (const y of [0.0, 0.085, 0.17]) part(-0.5, y, 0.2, 0.1, 0.05);
    // index finger
    part(-0.5, -0.17, 0.5, 0.15, 0.075);
    // thumb, folded over the fist
    g.save();
    g.translate(-s * 0.62, s * 0.0);
    g.rotate(0.22);
    part(-0.02, -0.05, 0.27, 0.1, 0.05);
    g.restore();
    if (!shade) {
      // the three stitch lines on the back of the hand
      g.beginPath();
      for (const y of [-0.13, -0.08, -0.03]) { g.moveTo(-s * 0.76, s * y); g.lineTo(-s * 0.66, s * y); }
      g.lineWidth = lw * 0.55;
      g.stroke();
    }
  }

  /** Comic burst with a word (e.g. POKE!) that pops on a spring and fades. */
  function burst(x, y, τ, text, px, rot, color) {
    if (τ < 0 || τ > 0.5) return;
    const p = spring(τ, 18, 7);
    const a = 1 - clamp((τ - 0.36) / 0.14);
    g.save();
    g.globalAlpha *= a;
    g.translate(x, y);
    g.rotate(rot);
    g.scale(p, p);
    g.font = font('display', px);
    const r = g.measureText(text).width * 0.72 + px * 0.25;
    star(5 * U, 7 * U, r * 0.66, r, 12, 0.13);
    g.fillStyle = C.ink; g.fill();
    star(0, 0, r * 0.66, r, 12, 0.13);
    g.fillStyle = color; g.fill();
    g.lineWidth = 5 * U; g.strokeStyle = C.ink; g.stroke();
    logoText(text, 0, px * 0.36, { px, fill: C.cream, shadow: [C.ink], depth: 0.05, sw: 0.06 });
    g.restore();
  }

  /** Point on screen for a world position: elements can pin themselves to the 3D scene. */
  const screenOf = (e) => (e.at3d && window.__TR?.project ? window.__TR.project(e.at3d) : null) || { x: W * (e.x ?? 0.5), y: H * (e.y ?? 0.5) };

  /** A gloved finger pokes a spot `hits` times (local seconds), with a POKE! burst on each jab.
   *  It flies in from `from` (radians: direction the glove comes from) and leaves after the last. */
  K.poke = (e, τ, u, dur) => {
    const P = screenOf(e);
    const ang = e.from ?? 0.55; // from the lower right
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const hits = e.hits || [0.3];
    const s = (e.size || 330) * U;
    const first = hits[0], last = hits[hits.length - 1];
    // distance of the fingertip back from the target: far offscreen before/after, small jabs between
    let back;
    if (τ < first) back = lerp(1400, 0, outCubic((τ - (first - 0.32)) / 0.32)) * U;
    else if (τ > last + 0.12) back = lerp(0, 1400, inCubic((τ - last - 0.12) / 0.4)) * U;
    else {
      let i = 0; while (i < hits.length - 1 && τ > hits[i + 1]) i++;
      const a = hits[i], b = hits[i + 1] ?? a + 0.3;
      const k = clamp((τ - a) / (b - a));
      back = Math.sin(Math.PI * Math.pow(k, 0.8)) * 90 * U; // pull back, then jab in on the next hit
    }
    for (const [i, h] of hits.entries()) {
      const o = e.bursts?.[i] || [[-150, -110], [150, -150], [-40, -200]][i % 3];
      burst(P.x + o[0] * U, P.y + o[1] * U, τ - h, e.word || 'POKE!', (e.px || 64) * U, (i % 2 ? 0.12 : -0.14), i % 2 ? C.mustard : C.ketchup);
    }
    if (back > 1300 * U) return;
    // the jab squashes the glove a touch on contact
    const hitNear = Math.min(...hits.map((h) => Math.abs(τ - h)));
    const sq = Math.exp(-Math.pow(hitNear / 0.05, 2)) * 0.12;
    // turned to point back along `from`; the mirror keeps the knuckles below the finger, not above it
    for (const shade of [C.ink, null]) {
      g.save();
      g.translate(P.x + dx * back + (shade ? 8 * U : 0), P.y + dy * back + (shade ? 11 * U : 0));
      g.rotate(ang + Math.PI);
      g.scale(1 - sq, -(1 + sq * 0.6));
      glove(s, shade);
      g.restore();
    }
  };

  /** A plain, brand-free device slab (rounded rectangle, no notch, buttons or logos) showing a live
   *  image fed per frame with __MG.image(name, dataURL). Sized by screen height in design px. */
  K.device = (e, τ, u, dur) => {
    const im = imgs[e.img];
    const sh = (e.h || 860) * U;
    const ar = e.aspect || 390 / 844;
    const sw = sh * ar;
    const bez = (e.bezel || 22) * U;
    const R = (e.radius || 50) * U;
    const p = spring(τ - (e.at || 0), 11, 5.5);
    // no exit by default: the slab usually leaves under a wipe, and a shrink would show the card behind it
    const sc = e.exit ? exitScale(clamp((τ - (dur - 0.3)) / 0.3)) : 1;
    if (p <= 0 || sc <= 0.01) return;
    const cx = W * (e.x ?? 0.5), cy = H * (e.y ?? 0.5);
    g.save();
    g.translate(cx, cy + (1 - p) * H * 0.9 + Math.sin(τ * 1.6) * 6 * U);
    g.rotate((e.tilt ?? 0.05) + Math.sin(τ * 1.1) * 0.01 + wobble(τ - (e.at || 0), 11, 5.5, 0.05));
    g.scale(sc, sc);
    const ow = sw + bez * 2, oh = sh + bez * 2;
    rrect(-ow / 2 + 16 * U, -oh / 2 + 20 * U, ow, oh, R);
    g.fillStyle = C.ink; g.fill();
    rrect(-ow / 2, -oh / 2, ow, oh, R);
    g.fillStyle = C.charcoal; g.fill();
    g.lineWidth = 7 * U; g.strokeStyle = C.ink; g.stroke();
    // a soft highlight along the slab's edge so it reads as an object, not a hole
    rrect(-ow / 2 + 5 * U, -oh / 2 + 5 * U, ow - 10 * U, oh - 10 * U, R - 5 * U);
    g.lineWidth = 3 * U; g.strokeStyle = 'rgba(255,246,229,0.18)'; g.stroke();
    rrect(-sw / 2, -sh / 2, sw, sh, Math.max(8 * U, R - bez * 1.1)); // tight inner corners: the HUD runs close to them
    g.save();
    g.clip();
    g.fillStyle = '#000'; g.fillRect(-sw / 2, -sh / 2, sw, sh);
    if (im) { g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(im, -sw / 2, -sh / 2, sw, sh); }
    g.restore();
    g.restore();
  };

  window.__MG = {
    C,
    load(list) { els = list.slice(); ensure(); return els.length; },
    /** Swap in the next frame of a live image (a data URL); resolves once it is decoded. */
    async image(name, src) {
      const im = new Image();
      im.src = src;
      await im.decode();
      imgs[name] = im;
      return true;
    },
    draw(t) {
      ensure();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      const order = { card: 0, endcard: 0, device: 1, bars: 1, callout: 2, chip: 2, poke: 3, sticker: 3, stamp: 3, flash: 4, wipe: 5 };
      const live = els.filter((e) => t >= e.t0 && t < e.t1).sort((a, b) => (order[a.kind] ?? 2) - (order[b.kind] ?? 2));
      for (const e of live) {
        const fn = K[e.kind];
        if (!fn) continue;
        g.save();
        try { fn(e, t - e.t0, (t - e.t0) / (e.t1 - e.t0), e.t1 - e.t0); } catch (err) { console.error('[mg]', e.kind, err); }
        g.restore();
      }
      return live.length;
    },
  };
})();
