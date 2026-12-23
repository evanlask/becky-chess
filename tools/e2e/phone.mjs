// E2E: phones and tablets. For every size: every screen and dialog is audited (nothing offscreen,
// overflowing or overlapping, touch targets >= 44 px, text size), the board is fully framed (all 64
// square centres plus far-rank King crowns inside #board-slot with no HUD over them), and a scripted
// touch game runs (tap-tap move, drag move, pinch, orbit, a grabbed piece never orbits, promotion by
// touch, undo, a dialog round trip). Also: the Meet name lines up under its role pill, a
// confirm over the setup card covers its sticky start bar, the on-screen keyboard keeps the layout.
// Corn Dog Mode is switched on only for the secret shots; the AI game starts from a fresh load.
// SHOTS=1 also writes <SHOT_DIR>/<screen>_<WxH>.png.
//   CDP_PORT=9376 node tools/cdp.mjs run tools/e2e/phone.mjs --tab becky-chess
// Env: PHONE_SIZES=390x844,844x390 (default: all), SHOTS=1, SHOT_SIZES (default 390x844,375x667,844x390,768x1024),
//   PHONE_HTML (default E2E_HTML, else dist/becky-chess.debug.html), SHOT_DIR (default art/previews/phone/), ONLY=pinch (just the pinch regression),
//   ONLY=sheet (just the More-sheet double tap at 390x844)
// With SHOTS=1, Math.random is seeded and each shot also has a _ui twin with the canvas hidden, for pixel diffs of the DOM.
import { ROOT, pageUrl, quiet, until, loaded } from './_env.mjs';
const HTML = pageUrl('PHONE_HTML');
const OUT = process.env.SHOT_DIR || `${ROOT}art/previews/phone/`;
const ALL = ['360x780', '375x667', '390x844', '430x932', '667x375', '844x390', '932x430', '768x1024', '820x1180', '1180x820'];
const SIZES = (process.env.PHONE_SIZES || ALL.join(',')).split(',');
const SHOTS = process.env.SHOTS === '1';
const SHOT_SIZES = (process.env.SHOT_SIZES || '390x844,375x667,844x390,768x1024').split(',');
const TABLET = (s) => Math.min(...s.split('x').map(Number)) >= 700;

// ---------------------------------------------------------------- in-page audit helpers
const HELPERS = `(() => {
  if (window.__pc) return true;
  const W = () => innerWidth, H = () => innerHeight;
  const cs = (el) => getComputedStyle(el);
  const shown = (el) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const s = cs(e);
      if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.05) return false;
      if (e.getAttribute('aria-hidden') === 'true' && e !== el) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  // intentionally parked off screen: closed drawers, screen-reader-only text
  const parked = (el) => !!el.closest('.receipt:not(.drawer-open), html[data-layout="compact"] .rail-left:not(.drawer-open), .sr-only, .meet-tab-label, .debug-panel, .pop-layer, .closing');
  const clipParent = (el) => {
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      const s = cs(e);
      if (/(auto|scroll|hidden|clip)/.test(s.overflowY + s.overflowX)) return e;
    }
    return null;
  };
  const name = (el) => (el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '') +
    (el.dataset.act ? '[' + el.dataset.act + ']' : '') + (el.dataset.menu ? '[' + el.dataset.menu + ']' : '') + (el.textContent ? ' "' + el.textContent.trim().slice(0, 18) + '"' : ''));
  const TARGETS = 'button, input, select, textarea, [role="tab"], [role="switch"], a[href]';
  const stickyOf = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) if (cs(e).position === 'sticky') return e; return null; };
  function audit(scopeSel) {
    const scopes = [...document.querySelectorAll(scopeSel)].filter(shown);
    const res = { scope: scopes.length, offscreen: [], small: [], overlap: [], overflow: [], tiny: [], minFont: 99, targets: 0 };
    if (document.documentElement.scrollWidth > W() + 1 || document.documentElement.scrollHeight > H() + 1) res.overflow.push('page scrolls ' + document.documentElement.scrollWidth + 'x' + document.documentElement.scrollHeight);
    const targets = [];
    for (const scope of scopes) {
      for (const el of [scope, ...scope.querySelectorAll('*')]) {
        if (!shown(el) || parked(el)) continue;
        const r = el.getBoundingClientRect();
        const clip = clipParent(el);
        const s = cs(el);
        // horizontal: always inside the window and inside any clipping parent
        const box = clip ? clip.getBoundingClientRect() : { left: 0, right: W(), top: 0, bottom: H() };
        let scrollsY = false;
        for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) if (/(auto|scroll)/.test(cs(e).overflowY) && e.scrollHeight > e.clientHeight + 1) { scrollsY = true; break; }
        if (r.left < Math.max(0, box.left) - 1.5 || r.right > Math.min(W(), box.right) + 1.5) res.offscreen.push(name(el) + ' x ' + Math.round(r.left) + '..' + Math.round(r.right));
        else if (!scrollsY && (r.top < Math.max(0, box.top) - 1.5 || r.bottom > Math.min(H(), box.bottom) + 1.5)) res.offscreen.push(name(el) + ' y ' + Math.round(r.top) + '..' + Math.round(r.bottom));
        // clipped content (an ellipsis or line clamp is deliberate)
        if (el.scrollWidth > el.clientWidth + 2 && /(hidden|clip|auto|scroll)/.test(s.overflowX) && s.textOverflow !== 'ellipsis' && s.webkitLineClamp === 'none' && !el.classList.contains('bag'))
          res.overflow.push(name(el) + ' ' + el.scrollWidth + '>' + el.clientWidth);
        if (el.matches(TARGETS)) targets.push(el);
        for (const n of el.childNodes) {
          if (n.nodeType !== 3 || !n.textContent.trim()) continue;
          if (el.closest('.spice, .meter, [aria-hidden="true"], .debug-panel, .glyph')) continue;
          const f = parseFloat(s.fontSize);
          res.minFont = Math.min(res.minFont, f);
          if (f < 13.9) res.tiny.push(name(el) + ' ' + f + 'px');
        }
      }
    }
    res.targets = targets.length;
    for (const el of targets) {
      let r = el.getBoundingClientRect();
      const row = el.closest('.set-toggle');
      if (row && el.matches('[role="switch"]')) r = row.getBoundingClientRect();
      if (r.width < 43.5 || r.height < 43.5) res.small.push(name(el) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    }
    const rects = targets.map((el) => [el, el.getBoundingClientRect()]);
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const [a, A] = rects[i], [b, B] = rects[j];
      if (a.contains(b) || b.contains(a)) continue;
      // a sticky bar over content that scrolls out from under it is fine
      if (stickyOf(a) !== stickyOf(b)) continue;
      const ox = Math.min(A.right, B.right) - Math.max(A.left, B.left);
      const oy = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
      if (ox > 3 && oy > 3) res.overlap.push(name(a) + ' / ' + name(b));
    }
    res.tiny = [...new Set(res.tiny)];
    return res;
  }
  function hudPanels() {
    const els = [...document.querySelectorAll('.hud .brand, .hud .status, .hud .top-actions, .hud .plate, .hud .actions')].filter((e) => shown(e));
    const out = [];
    for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
      const A = els[i].getBoundingClientRect(), B = els[j].getBoundingClientRect();
      if (Math.min(A.right, B.right) - Math.max(A.left, B.left) > 1 && Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top) > 1) out.push(name(els[i]) + ' / ' + name(els[j]));
    }
    return out;
  }
  function board() {
    const slot = beckyChess.slotRect();
    const canvas = document.getElementById('stage');
    const pts = [...Object.entries(beckyChess.allSquares()), ...beckyChess.farTops().map((p) => [p.sq, p])];
    const outside = [], covered = [];
    for (const [sq, p] of pts) {
      if (p.x < slot.x || p.x > slot.x + slot.w || p.y < slot.y || p.y > slot.y + slot.h) outside.push(sq + '@' + Math.round(p.x) + ',' + Math.round(p.y));
      else if (document.elementFromPoint(p.x, p.y) !== canvas) covered.push(sq + ':' + name(document.elementFromPoint(p.x, p.y) || document.body));
    }
    return { outside, covered, slot, n: pts.length };
  }
  window.__pc = { audit, board, hudPanels, shown };
  return true;
})()`;

export default async function phone(t) {
  const touch = {
    async start(pts) { await t.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts.map(([x, y], id) => ({ x, y, id })) }); },
    async move(pts) { await t.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts.map(([x, y], id) => ({ x, y, id })) }); },
    async end() { await t.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); },
    async tap(x, y) { await this.start([[x, y]]); await t.sleep(60); await this.end(); await t.sleep(120); },
    async drag(x1, y1, x2, y2, steps = 12) {
      await this.start([[x1, y1]]);
      for (let i = 1; i <= steps; i++) { await t.sleep(16); await this.move([[x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps]]); }
      await t.sleep(40);
      await this.end();
      await t.sleep(120);
    },
    async pinch(cx, cy, r0, r1, steps = 10) {
      await this.start([[cx - r0, cy], [cx + r0, cy]]);
      for (let i = 1; i <= steps; i++) { const r = r0 + (r1 - r0) * i / steps; await t.sleep(16); await this.move([[cx - r, cy], [cx + r, cy]]); }
      await this.end();
      await t.sleep(200);
    },
  };
  // like a person would: scroll the control into view (clear of sticky bars) before touching it
  const at = (sel) => t.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => window.__pc.shown(x)); if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const tapSel = async (sel) => { let p = await at(sel); for (const t0 = Date.now(); !p && Date.now() - t0 < 2500;) { await t.sleep(50); p = await at(sel); } t.assert(!!p, `  touch target ${sel}`); if (p) await touch.tap(p.x, p.y); await quiet(t, 350); return !!p; };
  const tapText = async (text) => {
    const p = await t.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => window.__pc.shown(x) && x.textContent.trim() === ${JSON.stringify(text)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    t.assert(!!p, `  button "${text}"`);
    if (p) await touch.tap(p.x, p.y);
    await quiet(t, 400);
  };
  // triangles per frame: min over a few frames = the main pass (+ post); max = with a shadow-map refresh
  const tris = async () => {
    const v = [];
    for (let i = 0; i < 12; i++) { v.push((await t.eval('beckyChess.renderInfo()')).triangles); await t.sleep(35); }
    return `main ${Math.min(...v)} / with shadows ${Math.max(...v)}`;
  };
  let size = '';
  const shot = async (label) => {
    if (!SHOTS || !SHOT_SIZES.includes(size)) return;
    await t.eval(`document.querySelector('.debug-panel') && (document.querySelector('.debug-panel').style.display = 'none')`);
    await t.shot(`${OUT}${label}_${size}.png`, 1300);
    await t.eval(`document.getElementById('stage').style.visibility = 'hidden'`);
    await t.sleep(80);
    await t.shot(`${OUT}${label}_${size}_ui.png`, 1300);
    await t.eval(`document.getElementById('stage').style.visibility = ''`);
  };
  if (SHOTS) {
    // the same stored settings for every build: none
    await t.reload(`${HTML}?debug=1&nobench`);
    await t.eval(`localStorage.clear()`);
    await t.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { let s = 12345; Math.random = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648); })()` });
  }
  const summary = [];
  const check = async (label, scope, { board = false } = {}) => {
    await quiet(t, 450);
    await t.eval(HELPERS);
    const a = await t.eval(`window.__pc.audit(${JSON.stringify(scope)})`);
    const bad = [...a.offscreen.map((x) => 'off ' + x), ...a.overflow.map((x) => 'overflow ' + x), ...a.small.map((x) => 'small ' + x), ...a.overlap.map((x) => 'overlap ' + x)];
    t.assert(a.scope > 0 && !bad.length, `${size} ${label}: ${a.targets} targets fit, none small or overlapping${bad.length ? ' -- ' + bad.slice(0, 6).join(' | ') : ''}`);
    t.assert(a.minFont >= 12.9, `${size} ${label}: text >= 13 px (min ${a.minFont})`);
    if (a.tiny.length) summary.push(`${size} ${label} under 14px: ${a.tiny.slice(0, 5).join('; ')}`);
    if (board) {
      const b = await t.eval('window.__pc.board()');
      const clash = await t.eval('window.__pc.hudPanels()');
      t.assert(!b.outside.length && !b.covered.length, `${size} ${label}: ${b.n} board points inside the slot, none under the HUD${b.outside.length || b.covered.length ? ' -- ' + [...b.outside, ...b.covered].slice(0, 6).join(' ') : ''}`);
      t.assert(!clash.length, `${size} ${label}: HUD panels don't overlap${clash.length ? ' -- ' + clash.join(' | ') : ''}`);
    }
    await shot(label);
  };
  const open = async (q) => {
    await t.reload(`${HTML}?debug=1&nobench${q}`);
    await loaded(t, 3000);
    await t.eval(HELPERS);
    await t.eval(`document.querySelector('.debug-panel') && (document.querySelector('.debug-panel').style.display = 'none')`);
  };
  const waitPhase = async (ph, ms = 15000) => {
    for (let i = 0; i < ms / 50; i++) { if (await t.eval('beckyChess.titlePhase()') === ph) return true; await t.sleep(50); }
    return false;
  };

  // a pinch whose first finger lifts over the HUD (its pointerup never reached the canvas) used to leave
  // the board deaf to every later touch
  const pinchThenLiftOverHud = async () => {
    const slot = await t.eval('beckyChess.slotRect()');
    const hudAt = await at('.status');
    const cx = slot.x + slot.w / 2, cy = slot.y + slot.h / 2;
    let a = [cx - 40, cy], b = [cx + 40, cy];
    await t.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a[0], y: a[1], id: 0 }] });
    await t.sleep(40);
    await t.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a[0], y: a[1], id: 0 }, { x: b[0], y: b[1], id: 1 }] });
    for (let i = 1; i <= 8; i++) {
      await t.sleep(16);
      a = [cx - 40 - i * 6, cy]; b = [cx + 40 + i * 6, cy];
      await t.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a[0], y: a[1], id: 0 }, { x: b[0], y: b[1], id: 1 }] });
    }
    // the first finger slides up onto the status pill and lifts there; then the second lifts on the board
    for (let i = 1; i <= 8; i++) {
      await t.sleep(16);
      const p = [a[0] + (hudAt.x - a[0]) * i / 8, a[1] + (hudAt.y - a[1]) * i / 8];
      await t.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p[0], y: p[1], id: 0 }, { x: b[0], y: b[1], id: 1 }] });
    }
    await t.sleep(30);
    await t.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: b[0], y: b[1], id: 1 }] });
    await t.sleep(30);
    await t.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await t.sleep(400);
  };
  const pinchRegression = async () => {
    await t.eval(`beckyChess.getState().selected && beckyChess.tap(beckyChess.getState().selected)`);
    const before = (await t.eval('beckyChess.getState()')).history.length;
    const sq = before % 2 ? 'd7' : 'd2';
    await pinchThenLiftOverHud();
    // back to the resting view (by code: a touch here is what's being tested), so the pawn is easy to hit
    await t.eval('beckyChess.controller.recenter()');
    await quiet(t, 1200);
    const p = await t.eval(`beckyChess.pieceToClient('${sq}')`);
    await touch.tap(p.x, p.y);
    const st = await t.eval('beckyChess.getState()');
    t.assert(st.selected === sq, `${size}: after a pinch whose first finger lifted over the HUD, a tap selects ${sq} (selected: ${st.selected})`);
    if (st.selected) await t.eval(`beckyChess.tap('${st.selected}')`);
  };
  // a double tap on a More-sheet action: the second tap lands on the closing sheet's backdrop, not on
  // Undo or Hint in the action bar under it (the backdrop used to go inert at once, letting it through)
  const sheetRegression = async (S) => {
    await t.viewport(S, { touch: true, mobile: true, dpr: 3 });
    await open('&mode=ai&level=1&side=w&fast');
    await t.eval('beckyChess.waitIdle(10000)');
    await t.eval(`beckyChess.move('e2e4')`);
    await t.eval('beckyChess.waitIdle(15000)');
    await t.sleep(600);
    const h0 = (await t.eval('beckyChess.getState()')).history.length;
    await tapSel('[data-act="more"]');
    await t.sleep(200);
    const p = await at('.dialog [data-more="draw"]');
    t.assert(!!p, `${S}: More sheet open`);
    if (!p) return;
    await t.eval(`(() => { window.__pd = []; if (!window.__pdOn) { window.__pdOn = true; window.addEventListener('pointerdown', (e) => { const el = e.target; window.__pd.push({ el: String(el.className?.baseVal ?? el.className ?? el.tagName) || el.id, layer: !!el.closest?.('.dialog-layer'), behind: !!el.closest?.('#stage, .hud') }); }, true); } return true; })()`);
    for (let k = 0; k < 2; k++) {
      await touch.start([[p.x, p.y]]);
      await t.sleep(40);
      await touch.end();
      await t.sleep(30);
    }
    await t.sleep(800);
    const pd = await t.eval('window.__pd');
    const st = await t.eval('beckyChess.getState()');
    t.assert(pd.length === 2 && pd[1].layer && !pd[1].behind, `${S}: double tap on Draw in the More sheet, the second tap stays off the HUD and board (${pd[1]?.el}${pd[1]?.behind ? ', behind' : ''})`);
    t.assert(st.history.length === h0, `${S}: and nothing under the sheet acted (moves ${h0} -> ${st.history.length})`);
    await t.eval('beckyChess.waitIdle(8000)');
  };
  if (process.env.ONLY === 'sheet') {
    await sheetRegression('390x844');
    await t.viewport(null);
    return;
  }
  if (process.env.ONLY === 'pinch') {
    for (const S of SIZES) {
      size = S;
      await t.viewport(S, { touch: true, mobile: true, dpr: TABLET(S) ? 2 : 3 });
      await open('&mode=2p&fast');
      await t.eval('beckyChess.waitIdle(8000)');
      await pinchRegression();
    }
    await t.viewport(null);
    return;
  }

  for (const S of SIZES) {
    size = S;
    t.log(`# ${S}`);
    await t.viewport(S, { touch: true, mobile: true, dpr: TABLET(S) ? 2 : 3 });

    // ------------------------------------------------------------ title, menu and cards
    await t.reload(`${HTML}?debug=1&nobench`);
    await t.sleep(250);
    await t.eval(HELPERS);
    await t.eval(`document.querySelector('.debug-panel') && (document.querySelector('.debug-panel').style.display = 'none')`);
    if (await t.eval('beckyChess.titlePhase()') === 'loading') await check('loading', '.title-screen');
    t.assert(await waitPhase('ready'), `${S}: title ready`);
    t.log('  layout', await t.eval('document.documentElement.dataset.layout + " / " + document.documentElement.dataset.input'));
    await check('title-ready', '.title-screen');
    await tapSel('.fire-btn');
    t.assert(await t.eval('beckyChess.titlePhase()') === 'menu', `${S}: fire up by touch`);
    await quiet(t, 600);
    await check('title-menu', '.title-screen');

    await tapSel('[data-menu="ai"]');
    t.assert(await t.eval('beckyChess.screen()') === 'setup', `${S}: setup by touch`);
    await check('setup-ai', '.card-screen');
    await tapSel('[data-level="4"]');
    t.assert(await t.eval(`document.querySelector('[data-level="4"]').classList.contains('on')`), `${S}: ladder card picks by touch`);
    await tapSel('[data-side="b"]');
    // the on-screen keyboard: focus the name field, then shrink the viewport like a keyboard would
    await tapSel('.card-setup .name-in');
    const [w, h] = S.split('x').map(Number);
    const layoutBefore = await t.eval('document.documentElement.dataset.layout');
    const sideCols = () => t.eval(`['.sides', '.ladder'].map((s) => { const e = document.querySelector('.card-setup ' + s); return e ? getComputedStyle(e).gridTemplateColumns.split(' ').length + ' cols' : '-'; }).join(', ')`);
    const colsBefore = await sideCols();
    await t.viewport(`${w}x${Math.round(h * (h > w ? 0.56 : 0.45))}`, { touch: true, mobile: true, dpr: TABLET(S) ? 2 : 3 });
    await t.sleep(900);
    const kb = await t.eval(`(() => { const r = document.querySelector('.card-setup .name-in').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, H: innerHeight, focused: document.activeElement?.classList.contains('name-in') }; })()`);
    t.assert(kb.focused && kb.top >= 0 && kb.bottom <= kb.H, `${S}: name field stays in view above the keyboard (${Math.round(kb.top)}..${Math.round(kb.bottom)} of ${kb.H})`);
    const kbLayout = await t.eval('document.documentElement.dataset.layout');
    t.assert(kbLayout === layoutBefore, `${S}: keyboard up keeps the ${layoutBefore} layout (got ${kbLayout})`);
    const colsKb = await sideCols();
    t.assert(colsKb === colsBefore, `${S}: keyboard up keeps the team picker columns (${colsBefore} / ${colsKb})`);
    const kbClash = await t.eval(`(() => { const c = document.querySelector('.card-setup').getBoundingClientRect(); return [...document.querySelectorAll('.title-mute, .hud .chip-btn, .menu-chip')].filter((e) => window.__pc.shown(e)).map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.right > c.left + 1 && r.left < c.right - 1 && r.bottom > c.top + 1 && r.top < c.bottom - 1).map(([e]) => e.className); })()`);
    t.assert(!kbClash.length, `${S}: keyboard up, no chip sits on the setup card${kbClash.length ? ' -- ' + kbClash.join(' | ') : ''}`);
    await shot('setup-keyboard');
    await t.eval('document.activeElement.blur()');
    await t.viewport(S, { touch: true, mobile: true, dpr: TABLET(S) ? 2 : 3 });
    await t.sleep(700);
    await tapSel('.tab[data-mode="2p"]');
    await check('setup-2p', '.card-screen');
    await tapSel('.card-close');
    t.assert(await t.eval('beckyChess.screen()') === 'title', `${S}: setup closes by touch`);

    await tapSel('[data-menu="settings"]');
    await check('condiments', '.card-screen');
    const coords = await t.eval(`beckyChess.settings.get('coords')`);
    await tapSel('[data-row="coords"] .set-label');
    t.assert(await t.eval(`beckyChess.settings.get('coords')`) === !coords, `${S}: a whole settings row toggles`);
    await tapSel('[data-row="coords"] .set-label');
    await tapSel('.card-settings .card-close');

    await tapSel('[data-menu="rules"]');
    await check('rules', '.card-screen');
    t.assert(!(await t.eval(`window.__pc.shown(document.querySelector('.keys'))`)), `${S}: key hints hidden on a touch-only screen`);
    await tapSel('.card-rules .dialog-buttons .act');

    await tapSel('[data-menu="meet"]');
    await quiet(t, 600);
    await check('meet', '.card-screen');
    const meetAlign = async (tag) => {
      const m = await t.eval(`(() => { const r = (s) => document.querySelector('.meet-info ' + s).getBoundingClientRect(); const role = r('.meet-role'), name = r('.meet-name'), team = r('.meet-team'); return { role: [role.left, role.bottom], name: [name.left, name.top], team: team.left }; })()`);
      t.assert(Math.abs(m.name[0] - m.team) < 2 && Math.abs(m.name[0] - m.role[0]) < 2 && m.name[1] >= m.role[1] + 4,
        `${S}: ${tag} name lines up with its pill and tagline, clear of the pill (left ${Math.round(m.name[0])}/${Math.round(m.role[0])}/${Math.round(m.team)}, gap ${Math.round(m.name[1] - m.role[1])})`);
    };
    await meetAlign('meet');
    await tapSel('.meet-tab[data-type="Q"]');
    t.assert(/Queen/.test(await t.eval(`document.querySelector('.meet-name').textContent`)), `${S}: meet tab by touch`);
    await tapSel('.card-meet .card-close');
    // the secret tab: the swipe Konami (up up down down left right left right, two taps on the logo)
    const cx = w / 2, cy = h * 0.5;
    for (const [dx, dy] of [[0, -1], [0, -1], [0, 1], [0, 1], [-1, 0], [1, 0], [-1, 0], [1, 0]]) await touch.drag(cx - dx * 40, cy - dy * 40, cx + dx * 40, cy + dy * 40, 4);
    const logo = await at('.title-word');
    await touch.tap(logo.x, logo.y);
    await touch.tap(logo.x, logo.y);
    let corn = false;
    for (let i = 0; i < 30 && !corn; i++) { await t.sleep(200); corn = await t.eval('!!beckyChess.getState().stats.cornDog'); }
    t.assert(corn, `${S}: swipe Konami turns on Corn Dog Mode`);
    await quiet(t, 1500);
    await tapSel('[data-menu="meet"]');
    await quiet(t, 500);
    const secret = await at('.meet-tab[data-type="C"]');
    t.assert(!!secret, `${S}: secret Corny tab after the swipe Konami`);
    if (secret) { await touch.tap(secret.x, secret.y); await quiet(t, 500); await check('meet-corny', '.card-screen'); await meetAlign('meet-corny'); }
    await tapSel('.card-meet .card-close');

    // ------------------------------------------------------------ an AI game: HUD, receipt, sheet, dialogs
    // from a fresh load, so Corn Dog Mode (switched on above) is off again
    await t.reload(`${HTML}?debug=1&nobench`);
    await t.sleep(250);
    await t.eval(HELPERS);
    await t.eval(`document.querySelector('.debug-panel') && (document.querySelector('.debug-panel').style.display = 'none')`);
    t.assert(await waitPhase('ready'), `${S}: title ready again`);
    await tapSel('.fire-btn');
    await quiet(t, 600);
    t.assert(!(await t.eval('!!beckyChess.getState().stats.cornDog')), `${S}: Corn Dog Mode off for the AI game`);
    await tapSel('[data-menu="ai"]');
    await tapSel('[data-level="1"]');
    await tapSel('[data-side="w"]');
    await tapSel('[data-start]');
    await quiet(t, 2500);
    await t.eval('beckyChess.waitIdle(10000)');
    t.assert(await t.eval('beckyChess.screen()') === null, `${S}: game started by touch`);
    await t.eval(`beckyChess.move('e2e4')`);
    await t.eval('beckyChess.waitIdle(15000)');
    await quiet(t, 900);
    await check('game', '.hud', { board: true });
    t.log('  rig', JSON.stringify(await t.eval('beckyChess.rig()')), 'tris', await tris());
    if (await at('[data-drawer="receipt"]')) {
      await tapSel('[data-drawer="receipt"]');
      t.assert(await t.eval(`document.querySelector('.receipt').classList.contains('drawer-open')`), `${S}: receipt drawer opens`);
      await check('receipt', '.receipt');
      await tapSel('[data-drawer="receipt"]');
      t.assert(!(await t.eval(`document.querySelector('.receipt').classList.contains('drawer-open')`)), `${S}: receipt drawer closes`);
    } else t.assert(await t.eval(`window.__pc.shown(document.querySelector('.receipt'))`), `${S}: receipt on show in the rail`);
    const bags = await t.eval(`[...document.querySelectorAll('.plate .bag')].map((b) => window.__pc.shown(b.closest('.plate')))`);
    t.assert(bags.every(Boolean) || await at('[data-drawer="bag"]'), `${S}: Doggy Bags on show (or one touch away)`);
    const moreBtn = await at('[data-act="more"]');
    if (moreBtn) {
      await touch.tap(moreBtn.x, moreBtn.y);
      await quiet(t, 450);
      await check('more-sheet', '.dialog-backdrop');
      await tapSel('.dialog [data-more="resign"]');
    } else await tapSel('[data-act="resign"]');
    t.assert(/confirm/.test(await t.eval('beckyChess.dialog() || ""')), `${S}: resign asks first`);
    await check('resign-confirm', '.dialog-backdrop');
    await tapText('Still hungry');
    t.assert(!(await t.eval('beckyChess.dialog()')), `${S}: dialog round trip (resign declined)`);
    // chips: settings, mute, menu
    await tapSel('.top-actions .chip-btn[aria-label="Condiments"]');
    t.assert(await t.eval('beckyChess.screen()') === 'settings', `${S}: Condiments from the game`);
    await tapSel('.card-settings .card-close');
    const muted = await t.eval(`beckyChess.settings.get('muted')`);
    await tapSel('.top-actions .chip-btn[aria-label^="Hush"], .top-actions .chip-btn[aria-label^="Bring"]');
    t.assert(await t.eval(`beckyChess.settings.get('muted')`) === !muted, `${S}: mute by touch`);
    await tapSel('.top-actions .chip-btn[aria-label^="Hush"], .top-actions .chip-btn[aria-label^="Bring"]');
    await tapSel('.menu-chip');
    t.assert(await t.eval('beckyChess.screen()') === 'title', `${S}: menu from the game`);
    await check('menu-ingame', '.title-screen');
    // a new game mid-game: the confirm covers the whole setup card, sticky start bar included
    await tapSel('[data-menu="ai"]');
    const startAt = await at('[data-start]');
    await touch.tap(startAt.x, startAt.y);
    await quiet(t, 600);
    t.assert(/confirm/.test(await t.eval('beckyChess.dialog() || ""')), `${S}: new game mid-game asks first`);
    const cover = await t.eval(`(() => { const b = document.querySelector('[data-start]').getBoundingClientRect(); const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return e ? (e.closest('.dialog-backdrop') ? 'backdrop' : e.className || e.tagName) : 'none'; })()`);
    t.assert(cover === 'backdrop', `${S}: the confirm's backdrop covers "Let's Grill!" (top element: ${cover})`);
    await check('new-game-confirm', '.dialog-backdrop');
    await tapText('Keep grilling');
    t.assert(!(await t.eval('beckyChess.dialog()')) && await t.eval('beckyChess.screen()') === 'setup', `${S}: Keep grilling goes back to the setup card`);
    await tapSel('.card-setup .card-close');
    t.assert(await t.eval('beckyChess.screen()') === 'title', `${S}: setup closes back to the menu`);
    await tapSel('[data-menu="resume"]');
    await t.eval('beckyChess.waitIdle(8000)');
    await quiet(t, 1500); // the camera glides back from the menu before Flip is measured
    // hint, flip, recenter, the AI's draw answer, game over
    await tapSel('[data-act="hint"]');
    await quiet(t, 600);
    const az0 = (await t.eval('beckyChess.rig()')).az;
    await tapSel('[data-act="flip"]');
    await quiet(t, 1600);
    const az1 = (await t.eval('beckyChess.rig()')).az;
    t.assert(Math.abs(Math.abs(az1 - az0) - Math.PI) < 0.1, `${S}: Flip by touch`);
    await check('game-flipped', '.hud', { board: true });
    await tapSel('[data-act="recenter"]');
    await quiet(t, 900);
    t.assert(Math.cos((await t.eval('beckyChess.rig()')).az) > 0.995, `${S}: Recenter by touch`);
    // game over (checkmate) and the draw offer in 2-player
    await t.eval(`beckyChess.loadFEN('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', { mode: 'ai', level: 1, human: 'w' })`);
    await t.eval(`beckyChess.move('d1d8')`);
    await until(t, `/gameover/.test(beckyChess.dialog() || '')`, 1800);
    t.assert(/gameover/.test(await t.eval('beckyChess.dialog() || ""')), `${S}: game over dialog`);
    await check('gameover', '.dialog-backdrop');
    await tapText('Admire the Carnage');

    // ------------------------------------------------------------ 2-player: the scripted touch game
    await open('&mode=2p&fast');
    await t.eval('beckyChess.waitIdle(8000)');
    await check('game-2p', '.hud', { board: true });
    // tap-tap move e2-e4
    let p = await t.eval(`beckyChess.pieceToClient('e2')`);
    await touch.tap(p.x, p.y);
    t.assert((await t.eval('beckyChess.getState()')).selected === 'e2', `${S}: touch selects e2`);
    p = await t.eval(`beckyChess.squareToClient('e4')`);
    await touch.tap(p.x, p.y);
    await t.eval('beckyChess.waitIdle(8000)');
    await quiet(t, 1200);
    t.assert((await t.eval('beckyChess.getState()')).history.length === 1, `${S}: tap-tap move e2-e4`);
    await t.eval('beckyChess.waitIdle(8000)');
    // drag move e7-e5 (after the 2-player camera swing)
    p = await t.eval(`beckyChess.pieceToClient('e7')`);
    let q = await t.eval(`beckyChess.squareToClient('e5')`);
    await touch.drag(p.x, p.y, q.x, q.y, 14);
    await t.eval('beckyChess.waitIdle(8000)');
    await quiet(t, 1200);
    t.assert((await t.eval('beckyChess.getState()')).history.length === 2, `${S}: drag move e7-e5`);
    await check('game-2p-swung', '.hud', { board: true });
    // a finger a little off the piece still grabs it (touch tolerance)
    p = await t.eval(`beckyChess.pieceToClient('g1')`);
    await touch.tap(p.x + 14, p.y + 6);
    t.assert((await t.eval('beckyChess.getState()')).selected === 'g1', `${S}: a near miss still picks the knight`);
    await touch.tap(p.x + 14, p.y + 6);
    // grabbing a movable piece and wiggling never orbits
    const r0 = await t.eval('beckyChess.rig()');
    p = await t.eval(`beckyChess.pieceToClient('d2')`);
    await touch.drag(p.x, p.y, p.x + 60, p.y + 4, 10);
    await quiet(t, 500);
    const r1 = await t.eval('beckyChess.rig()');
    t.assert(Math.abs(r1.az - r0.az) < 0.01 && (await t.eval('beckyChess.getState()')).history.length === 2, `${S}: dragging a piece to nowhere doesn't orbit`);
    await t.eval('beckyChess.getState().selected && beckyChess.tap(beckyChess.getState().selected)');
    // one-finger drag on empty board orbits
    const slot = await t.eval('beckyChess.slotRect()');
    p = await t.eval(`beckyChess.squareToClient('d4')`);
    await touch.drag(p.x, p.y, Math.min(slot.x + slot.w - 5, p.x + 90), p.y, 10);
    await quiet(t, 500);
    const r2 = await t.eval('beckyChess.rig()');
    t.assert(Math.abs(r2.az - r1.az) > 0.1, `${S}: one-finger drag on empty board orbits (${(r2.az - r1.az).toFixed(2)})`);
    // pinch zoom (in, then out)
    await quiet(t, 400);
    const z0 = (await t.eval('beckyChess.rig()')).zoom;
    await touch.pinch(slot.x + slot.w / 2, slot.y + slot.h / 2, 40, 110);
    await quiet(t, 500);
    const z1 = (await t.eval('beckyChess.rig()')).zoom;
    t.assert(z1 > z0 + 0.1, `${S}: pinch out zooms in (${z0.toFixed(2)} -> ${z1.toFixed(2)})`);
    await touch.pinch(slot.x + slot.w / 2, slot.y + slot.h / 2, 120, 30);
    await quiet(t, 600);
    const z2 = (await t.eval('beckyChess.rig()')).zoom;
    t.assert(z2 < z1 - 0.1, `${S}: pinch in zooms out (${z1.toFixed(2)} -> ${z2.toFixed(2)})`);
    t.log('  zoomed-out tris', await tris(), JSON.stringify(await t.eval('beckyChess.rig()')));
    if (z2 < 0.95) {
      const b = await t.eval('window.__pc.board()');
      t.assert(!b.outside.length, `${S}: zoomed out, the board still fits (${b.outside.slice(0, 4).join(' ')})`);
    }
    // the worst case for the triangle budget: zoomed out and looking straight down
    p = await t.eval(`beckyChess.squareToClient('d5')`);
    await touch.drag(p.x, Math.max(slot.y + 4, p.y - 120), p.x, Math.min(slot.y + slot.h - 4, p.y + 200), 12);
    await quiet(t, 700);
    t.log('  top-down zoomed-out tris', await tris(), JSON.stringify(await t.eval('beckyChess.rig()')));
    {
      const b = await t.eval('window.__pc.board()');
      t.assert(!b.outside.length, `${S}: top-down and zoomed out, the board still fits (${b.outside.slice(0, 4).join(' ')})`);
    }
    t.assert((await t.eval('beckyChess.getState()')).history.length === 2, `${S}: gestures made no moves`);
    // the 2-player draw offer
    await tapSel('[data-act="recenter"]');
    await quiet(t, 800);
    // SKIP_PINCH=1: before/after shot runs of an older build, whose board this would leave deaf
    if (process.env.SKIP_PINCH !== '1') {
      await pinchRegression();
      await tapSel('[data-act="recenter"]');
      await quiet(t, 800);
    }
    if (await at('[data-act="more"]')) { await tapSel('[data-act="more"]'); await tapSel('.dialog [data-more="draw"]'); } else await tapSel('[data-act="draw"]');
    t.assert(/confirm/.test(await t.eval('beckyChess.dialog() || ""')), `${S}: 2-player draw offer`);
    await check('draw-offer', '.dialog-backdrop');
    await tapText('No way, I’m hungry');
    // undo by touch
    await tapSel('[data-act="undo"]');
    await t.eval('beckyChess.waitIdle(8000)');
    await quiet(t, 900);
    t.assert((await t.eval('beckyChess.getState()')).history.length === 1, `${S}: undo by touch`);
    // promotion by touch
    await t.eval(`beckyChess.loadFEN('7k/P7/8/8/8/8/8/K7 w - - 0 1', { mode: '2p' })`);
    await quiet(t, 900);
    p = await t.eval(`beckyChess.pieceToClient('a7')`);
    await touch.tap(p.x, p.y);
    q = await t.eval(`beckyChess.squareToClient('a8')`);
    await touch.tap(q.x, q.y);
    await until(t, `/promo/.test(beckyChess.dialog() || '')`, 700);
    t.assert(/promo/.test(await t.eval('beckyChess.dialog() || ""')), `${S}: promotion dialog by touch`);
    await check('promotion', '.dialog-backdrop');
    await tapSel('[data-promo="n"]');
    await t.eval('beckyChess.waitIdle(8000)');
    t.assert(/^N6k/.test((await t.eval('beckyChess.getState()')).fen || ''), `${S}: promoted to a Knight by touch`);
    // pops and status lines
    await t.eval(`beckyChess.loadFEN('rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3', { mode: '2p' })`);
    await t.eval(`beckyChess.move('e5f6')`);
    await t.sleep(350);
    const pops = await t.eval(`[...document.querySelectorAll('.pop')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.top, innerWidth]; })`);
    t.assert(pops.length && pops.every(([l, r, top, W]) => l >= -1 && r <= W + 1 && top >= -1), `${S}: pop text stays on screen (${JSON.stringify(pops.map((x) => x.map(Math.round)))})`);
    await shot('pop');
    await t.eval('beckyChess.waitIdle(8000)');
    const st = await t.eval(`(() => { const s = document.querySelector('.status'); const r = s.getBoundingClientRect(); return { l: r.left, r: r.right, W: innerWidth, h: r.height }; })()`);
    t.assert(st.l >= 0 && st.r <= st.W, `${S}: status line fits (${Math.round(st.h)} px tall)`);

    // ------------------------------------------------------------ the recovery screens
    t.assert(await t.eval('beckyChess.loseContext(true)'), `${S}: context lost`);
    await until(t, `!!document.querySelector('.fatal')`, 600);
    await check('context-lost', '.fatal');
    await t.eval('beckyChess.loseContext(false)');
    await until(t, `!document.querySelector('.fatal')`, 1200);
    t.assert(!(await t.eval(`!!document.querySelector('.fatal')`)), `${S}: grill relit`);
    await t.reload(`${HTML}?debug=1&nowebgl`);
    await until(t, `!!document.querySelector('.fatal')`, 600);
    await t.eval(HELPERS);
    await check('no-webgl', '.fatal');
  }
  if (SIZES.includes('390x844')) await sheetRegression('390x844');
  for (const s of summary) t.log('  note:', s);
  await t.viewport(null);
}
