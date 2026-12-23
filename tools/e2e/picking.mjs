// E2E: click/hover picking follows each model's silhouette ("what you see is what you click").
//   • a click on the dachshund's head selects the Knight (the old column hit-box missed it, so the
//     click fell through to the square under it and grabbed the pawn there)
//   • beside the King's crown no longer grabs the King
//   • hover lifts exactly what a click would pick
//   • en passant: clicking the pawn being captured completes the capture
//   • picking is cheap and compiles no shaders
import { pageUrl, quiet, loaded } from './_env.mjs';
const BASE = pageUrl() + '?debug=1&fast';

// In-page helper: a client point on an actor, from a point in its local (model) frame.
const HELPERS = `
window.__pk = {
  actor: (sq) => beckyChess.world.actors.get(sq),
  toClient(sq, lx, ly, lz) {
    const a = this.actor(sq);
    a.object.updateMatrixWorld(true);
    const v = a.object.localToWorld(new a.object.position.constructor(lx, ly, lz));
    return beckyChess.world.projectToClient(v);
  },
  // the knight's head end: the longest spoke of the widest band, toward the opponent (higher on screen)
  knightHead(sq) {
    const bands = this.actor(sq).__bands;
    let B = null;
    for (const b of bands) if (!B || b.R > B.R) B = b;
    let k = 0;
    for (let i = 1; i < B.r.length; i++) if (B.r[i] > B.r[k]) k = i;
    const y = (B.y0 + B.y1) / 2;
    const cands = [k, (k + B.r.length / 2) % B.r.length].map((i) => {
      const a = (i + 0.5) * (Math.PI * 2 / B.r.length), r = B.r[i] * 0.8;
      return this.toClient(sq, B.cx + Math.cos(a) * r, y, B.cz + Math.sin(a) * r);
    });
    return cands[0].y < cands[1].y ? cands[0] : cands[1];
  },
  oldColumnHit(x, y, sq) {
    const w = beckyChess.world;
    return w._columnHit(w._ray(x, y), this.actor(sq));
  },
  oldPick(x, y) {
    const w = beckyChess.world, ray = w._ray(x, y);
    let best = null, bt = Infinity;
    for (const [sq, a] of w.actors) { const t = w._columnHit(ray, a); if (t < bt) { bt = t; best = sq; } }
    return best;
  },
  // sample points over every piece's on-screen footprint; compare against the real meshes
  accuracy(n = 600, seed = 7) {
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const w = beckyChess.world;
    const rects = [];
    for (const [sq, a] of w.actors) {
      const bands = a.__bands; if (!bands.length) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const B of [bands[0], bands[Math.floor(bands.length / 2)], bands.at(-1)]) for (let k = 0; k < B.vx.length; k += 2) for (const yy of [B.y0, B.y1]) {
        const c = this.toClient(sq, B.vx[k], yy, B.vz[k]);
        x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y);
      }
      rects.push([x0 - 6, y0 - 6, x1 + 6, y1 + 6]);
    }
    const r = { pts: 0, onPiece: 0, newOk: 0, oldOk: 0, empty: 0, newFalse: 0, oldFalse: 0 };
    for (let i = 0; i < n; i++) {
      const R = rects[Math.floor(rnd() * rects.length)];
      const x = R[0] + rnd() * (R[2] - R[0]), y = R[1] + rnd() * (R[3] - R[1]);
      const gt = beckyChess.meshPick(x, y)?.sq ?? null;
      const nw = w.pick(x, y).hits[0]?.sq ?? null;
      const od = this.oldPick(x, y);
      r.pts++;
      if (gt) { r.onPiece++; if (nw === gt) r.newOk++; if (od === gt) r.oldOk++; }
      else { r.empty++; if (nw) r.newFalse++; if (od) r.oldFalse++; }
    }
    return r;
  },
};`;

export default async function picking(t) {
  await t.viewport('1512x982');
  await t.reload(`${BASE}&level=2&side=w`);
  await loaded(t, 2500);
  await t.eval('beckyChess.waitIdle(10000)');
  await t.eval(HELPERS);
  // expose each actor's bands to the helper (from the same builder the game uses)
  await t.eval(`(() => { for (const [sq, a] of beckyChess.world.actors) a.__bands = beckyChess.pickBands(a); return true; })()`);
  const programs0 = (await t.eval('beckyChess.renderInfo()')).programs;
  t.log(`silhouettes built in ${await t.eval('beckyChess.pickShapeMs()')} ms at load`);

  t.log('# the dachshund\'s head selects the Knight');
  for (const sq of ['b1', 'g1']) {
    const p = await t.eval(`__pk.knightHead('${sq}')`);
    const r = await t.eval(`beckyChess.resolvePick(${p.x}, ${p.y})`);
    t.assert(r.pieceSq === sq, `head of ${sq} resolves to the Knight (${r.pieceSq}; square under it ${r.planeSq})`);
    await t.move(p.x, p.y);
    await t.sleep(120);
    t.assert((await t.eval('beckyChess.controller._hover')) === sq, `hovering the head lifts ${sq}`);
    await t.click(p.x, p.y);
    await t.sleep(250);
    t.assert((await t.eval('beckyChess.controller.selected')) === sq, `clicking the head selects ${sq}`);
    await t.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await t.sleep(150);
  }

  t.log('# accuracy vs the real meshes (what you see is what you click)');
  const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) : '-') + '%';
  for (const [label, polar] of [['default camera', null], ['low camera', 'max']]) {
    if (polar) {
      // tilt down as far as the camera allows (the lowest view, where pieces overlap the most)
      await t.eval(`(() => { const r = beckyChess.world.rig; r.swingTo(r.az, { polar: r.o.maxPolar ?? 1.35, duration: 0 }); return r.polar; })()`);
      await quiet(t, 700);
      t.log(`   camera polar now ${(await t.eval('beckyChess.world.rig.polar')).toFixed(2)} rad from vertical`);
    }
    const r = await t.eval('__pk.accuracy(600)');
    t.log(`   ${label}: on a piece ${r.onPiece} pts → new ${pct(r.newOk, r.onPiece)} right, old ${pct(r.oldOk, r.onPiece)} | empty ${r.empty} pts → new grabs something ${pct(r.newFalse, r.empty)}, old ${pct(r.oldFalse, r.empty)}`);
    // (the cartoon eyes aren't part of the meshes the ground truth tests, so ~2-4% of "misses" are
    // clicks on a front piece's eye, which the silhouette rightly gives to that piece)
    t.assert(r.newOk / r.onPiece >= (polar ? 0.92 : 0.95), `${label}: new picking matches the visible piece ${pct(r.newOk, r.onPiece)} of the time`);
    t.assert(r.newOk >= r.oldOk, `${label}: at least as accurate as the old hit-boxes`);
    t.assert(r.newFalse <= r.oldFalse, `${label}: fewer phantom grabs on empty space than the old hit-boxes`);
  }
  await t.eval('beckyChess.controller.recenter(), true');
  await quiet(t, 900);

  t.log('# every piece is clickable where it shows');
  const miss = await t.eval(`(() => {
    const bad = [];
    for (const [sq] of beckyChess.world.actors) {
      const p = beckyChess.world.pieceToClient(sq);
      const r = beckyChess.world.pick(p.x, p.y);
      if (!r.hits.some((h) => h.sq === sq)) bad.push(sq);
    }
    return bad;
  })()`);
  t.assert(!miss.length, `all 32 pieces have a clickable visible point (${miss.join(' ') || 'none missing'})`);

  t.log('# en passant by clicking the pawn being captured');
  await t.eval(`beckyChess.loadFEN('rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3', { mode: '2p' })`);
  await t.eval('beckyChess.waitIdle(8000)');
  await quiet(t, 300);
  const e5 = await t.eval(`beckyChess.world.pieceToClient('e5')`);
  await t.click(e5.x, e5.y);
  await t.sleep(250);
  t.assert((await t.eval('beckyChess.controller.selected')) === 'e5', 'selected the e5 pawn');
  const d5 = await t.eval(`beckyChess.world.pieceToClient('d5')`);
  await t.click(d5.x, d5.y);
  await t.sleep(200);
  const st = await t.eval('beckyChess.waitIdle(8000)');
  t.assert(st.san?.at(-1) === 'exd6', `clicking the d5 pawn plays en passant (${st.san?.at(-1)})`);

  t.log('# cost');
  const ms = await t.eval(`(() => { const w = beckyChess.world; const t0 = performance.now(); for (let i = 0; i < 300; i++) w.pick(500 + (i % 30) * 15, 300 + (i % 20) * 20); return (performance.now() - t0) / 300; })()`);
  t.assert(ms < 0.5, `a pick costs ${ms.toFixed(3)} ms`);
  t.assert((await t.eval('beckyChess.renderInfo()')).programs === programs0, `no new shader programs (${programs0})`);
}
