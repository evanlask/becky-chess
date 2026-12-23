// E2E: layout at the four target window sizes (two MacBook defaults, a small laptop, a compact window).
// For each: all 64 squares inside #board-slot, no HUD panel overlapping another or the slot, a
// screenshot; in the compact layout the Doggy Bag / receipt drawers open and close.
// Run: npm run e2e -- --only layout
import { pageUrl, quiet, loaded } from './_env.mjs';
const BASE = pageUrl() + '?debug=1&mode=2p&fast';
const SIZES = ['1512x982', '1728x1117', '1280x800', '1024x700'];

export default async function layout(t) {
  for (const size of SIZES) {
    t.log(`# ${size}`);
    await t.viewport(size);
    await t.reload(BASE);
    await loaded(t, 2200);
    await t.eval('beckyChess.waitIdle(8000)');
    // play a few moves so the receipt and the bags have content
    for (const mv of ['e2e4', 'd7d5', 'e4d5', 'd8d5', 'b1c3', 'd5a5']) await t.eval(`beckyChess.move('${mv}')`);
    await t.eval('beckyChess.waitIdle(8000)');
    await quiet(t, 900);
    const res = await t.eval(`(() => {
      const L = document.documentElement.dataset.layout;
      const slot = beckyChess.slotRect();
      let out = 0;
      for (const p of Object.values(beckyChess.allSquares())) if (p.x < slot.x || p.x > slot.x + slot.w || p.y < slot.y || p.y > slot.y + slot.h) out++;
      const vis = (el) => { if (!el) return false; const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05 && r.width > 4 && r.height > 4 && r.right > 0 && r.left < innerWidth; };
      const panels = [...document.querySelectorAll('.hud-top .brand, .hud-top .status, .hud-top .top-actions, .plate, .receipt, .actions')].filter(vis);
      const R = (el) => el.getBoundingClientRect();
      const hit = (a, b, m = 1) => a.left + m < b.right && b.left + m < a.right && a.top + m < b.bottom && b.top + m < a.bottom;
      const clashes = [];
      for (let i = 0; i < panels.length; i++) for (let j = i + 1; j < panels.length; j++) {
        if (panels[i].contains(panels[j]) || panels[j].contains(panels[i])) continue;
        if (hit(R(panels[i]), R(panels[j]))) clashes.push(panels[i].className.split(' ')[0] + ' x ' + panels[j].className.split(' ')[0]);
      }
      const s = { left: slot.x, top: slot.y, right: slot.x + slot.w, bottom: slot.y + slot.h };
      // the board itself (projected squares) must not sit under any panel
      const sq = Object.values(beckyChess.allSquares());
      const board = { left: Math.min(...sq.map(p => p.x)) - 20, right: Math.max(...sq.map(p => p.x)) + 20, top: Math.min(...sq.map(p => p.y)) - 40, bottom: Math.max(...sq.map(p => p.y)) + 20 };
      const overBoard = panels.filter((p) => hit(R(p), board, 6)).map((p) => p.className.split(' ')[0]);
      return { L, out, clashes, overBoard, slot: [Math.round(slot.w), Math.round(slot.h)], panels: panels.length };
    })()`);
    t.assert(res.out === 0, `${size} (${res.L}): all squares inside the slot ${res.slot.join('x')}`);
    t.assert(res.clashes.length === 0, `${size}: no overlapping panels ${res.clashes.join(', ')}`);
    t.assert(res.overBoard.length === 0, `${size}: no panel over the board ${res.overBoard.join(', ')}`);
    await t.shot(`.shots/layout-${size}.png`, 1400);
    if (res.L === 'compact') {
      for (const [chip, panel] of [['[data-drawer="bag"]', '.rail-left'], ['[data-drawer="receipt"]', '.receipt']]) {
        const sel = await t.eval(`beckyChess.rectOf('${chip}')`);
        t.assert(!!sel, `${size}: drawer chip for ${panel}`);
        if (!sel) continue;
        await t.click(sel.x, sel.y);
        await quiet(t, 450);
        t.assert(await t.eval(`document.querySelector('${panel}').classList.contains('drawer-open')`), `${size}: ${panel} drawer opens`);
        await t.shot(`.shots/layout-${size}-${panel.slice(1)}.png`, 1400);
        await t.click(sel.x, sel.y);
        await quiet(t, 450);
        t.assert(!(await t.eval(`document.querySelector('${panel}').classList.contains('drawer-open')`)), `${size}: ${panel} drawer closes`);
      }
    }
  }
  await t.viewport(null);
}
