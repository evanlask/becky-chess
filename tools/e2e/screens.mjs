// E2E: title, menu, setup, Meet the Dogs, Rules, Condiments, in-game menu and resume, with real clicks.
// Run: npm run e2e -- --only screens
// SCREENS_HTML=dist/other.html runs it against another build; ONLY=double runs just the double-press
// checks (and the second-press-during-a-close checks)
import { pageUrl, quiet, until } from './_env.mjs';
const BASE = pageUrl('SCREENS_HTML') + '?debug=1';

export default async function screens(t) {
  const click = async (sel) => {
    const r = await t.eval(`beckyChess.rectOf(${JSON.stringify(sel)})`);
    t.assert(!!r, `found ${sel}`);
    if (r) await t.click(r.x, r.y);
    return !!r;
  };
  const screen = () => t.eval('beckyChess.screen()');

  if (process.env.ONLY === 'double') return doublePress(t, click, screen);
  t.log('# Title: loading -> Fire up the grill! -> menu');
  await t.eval(`localStorage.removeItem('beckyChess.settings.v1')`);
  await t.reload(BASE);
  // wait for loading (not a fixed sleep: a background tab or a busy machine loads slower)
  let phase = null;
  for (let i = 0; i < 100 && phase !== 'ready'; i++) {
    phase = await t.eval('beckyChess.titlePhase()');
    if (phase !== 'ready') await t.sleep(100);
  }
  await until(t, 'beckyChess.portraits().length >= 14', 8000); // let the portraits land too (they render a few per frame; slower on a busy machine)
  t.assert(phase === 'ready', `title shows "Fire up the grill!" once loaded (${phase})`);
  t.assert((await t.eval('beckyChess.getState()')).state === 'TITLE', 'controller waits on the title');
  t.assert((await t.eval('beckyChess.portraits()')).length === 14, 'all 12 portraits rendered (plus the secret corn dog pair)');
  await click('.fire-btn');
  await quiet(t, 600);
  t.assert(await t.eval('beckyChess.titlePhase()') === 'menu', 'menu after firing up');
  t.assert((await t.eval('beckyChess.audioLog()')).some((e) => e.cue === 'music:start'), 'polka started on the gesture');

  t.log('# Meet the Dogs (live turntable, poke, switch dog and team)');
  const programs0 = (await t.eval('beckyChess.renderInfo()')).programs;
  await click('[data-menu="meet"]');
  await quiet(t, 900);
  t.assert(await screen() === 'meet', 'meet screen open');
  const st = await t.eval(`beckyChess.rectOf('.meet-stage')`);
  await t.click(st.x, st.y + 40);
  await t.sleep(200);
  t.assert(await t.eval(`!!document.querySelector('.pop-poke')`), 'poking the dog pops a quip');
  await click('[data-type="Q"]');
  await click('.team-btn.team-ketchup');
  await quiet(t, 500);
  t.assert(/Queen Chicago Dog/.test(await t.eval(`document.querySelector('.meet-name').textContent`)), 'switched to the Queen');
  await t.drag(st.x - 80, st.y, st.x + 120, st.y, 12, 200);
  await t.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))`);
  await quiet(t, 300);
  t.assert(/Bishop/.test(await t.eval(`document.querySelector('.meet-name').textContent`)), 'arrow key cycles to the Bishop');
  t.assert((await t.eval('beckyChess.renderInfo()')).programs === programs0, `the showcase compiles no new shaders (${programs0})`);
  t.assert(!(await t.eval(`!!document.querySelector('.meet-tab[data-type="C"]')`)), 'no secret menu before Corn Dog Mode is found');
  await t.shot('.shots/e2e-meet.png', 1400);
  await t.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await quiet(t, 400);
  t.assert(await screen() === 'title', 'Esc returns to the menu');

  t.log('# Secret menu: Corny joins Meet the Dogs once Corn Dog Mode is found');
  t.assert(await t.eval('beckyChess.eggs.cornDog(true)'), 'Corn Dog Mode turns on (behind the title menu)');
  await quiet(t, 700);
  t.assert(await t.eval('beckyChess.eggs.cornDog(false)'), 'and back off');
  await quiet(t, 700);
  await click('[data-menu="meet"]');
  await quiet(t, 900);
  t.assert(await t.eval(`!!document.querySelector('.meet-tab[data-type="C"] img')`), 'secret tab shows, with a portrait');
  await click('.meet-tab[data-type="C"]');
  await quiet(t, 600);
  t.assert(/Corny the Corn Dog/.test(await t.eval(`document.querySelector('.meet-name').textContent`)), 'Corny’s bio shows');
  t.assert((await t.eval('beckyChess.renderInfo()')).programs === programs0, 'the corn dog turntable compiles no new shaders');
  await t.shot('.shots/e2e-meet-secret.png', 1400);
  await t.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))`);
  await quiet(t, 300);
  t.assert(/King Frank/.test(await t.eval(`document.querySelector('.meet-name').textContent`)), 'arrow key wraps from Corny to the King');
  await t.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await quiet(t, 400);
  t.assert(await screen() === 'title', 'Esc returns to the menu');

  t.log('# Rules + Condiments');
  await click('[data-menu="rules"]');
  await quiet(t, 500);
  t.assert(await screen() === 'rules' && await t.eval(`document.querySelectorAll('.rules-piece').length`) === 6, 'rules list all six dogs');
  await t.eval('beckyChess.back()');
  await quiet(t, 400);
  await click('[data-menu="settings"]');
  await quiet(t, 500);
  t.assert(await screen() === 'settings', 'condiments open');
  await click('[data-setting="coords"]');
  t.assert(await t.eval(`beckyChess.settings.get('coords')`) === false, 'coordinates toggle off');
  await click('[data-setting="coords"]');
  await click('[data-setting="animSpeed"][data-v=\'"fast"\']');
  t.assert(await t.eval(`beckyChess.settings.get('animSpeed')`) === 'fast', 'animation speed set to Speed Eater');
  await click('[data-setting="animSpeed"][data-v=\'"normal"\']');
  await t.eval('beckyChess.back()');
  await quiet(t, 400);

  t.log('# Setup -> game');
  await click('[data-menu="ai"]');
  await quiet(t, 500);
  await click('[data-level="3"]');
  await click('[data-side="w"]');
  await click('[data-start]');
  let s = await t.eval('beckyChess.waitIdle(8000)');
  t.assert(s.state === 'IDLE' && s.level === 3 && s.mode === 'ai' && s.human === 'w', `game started vs Brad Wurst (${s.state})`);
  t.assert(await screen() === null && await t.eval(`document.documentElement.dataset.screen`) === 'game', 'screens closed, HUD showing');
  await quiet(t, 600);
  const fr = await t.eval(`(() => { const r = beckyChess.slotRect(); let bad = 0;
    for (const p of Object.values(beckyChess.allSquares())) if (p.x < r.x || p.x > r.x + r.w || p.y < r.y || p.y > r.y + r.h) bad++;
    return bad; })()`);
  t.assert(fr === 0, 'the board glided back into the game slot');

  t.log('# In-game menu pauses; resume');
  const a = await t.eval(`beckyChess.pieceToClient('e2')`);
  await t.click(a.x, a.y);
  await t.sleep(60);
  const b = await t.eval(`beckyChess.squareToClient('e4')`);
  await t.click(b.x, b.y);
  await t.sleep(150);
  await click('.menu-chip');
  await t.sleep(1800);
  s = await t.eval('beckyChess.getState()');
  t.assert(s.history.length === 1, `AI waits while the menu is open (${s.history.length} plies)`);
  t.assert(await t.eval(`!!document.querySelector('[data-menu="resume"]')`), '"Back to the Grill" offered');
  await click('[data-menu="resume"]');
  s = await t.eval('beckyChess.waitIdle(10000)');
  t.assert(s.history.length === 2 && s.state === 'IDLE', `AI replied after resume (${s.san.join(' ')})`);

  t.log('# Fresh Batch asks before tossing a game');
  await click('[data-act="newGame"]');
  await quiet(t, 400);
  t.assert(await screen() === 'setup', 'Fresh Batch opens setup');
  await click('[data-start]');
  await quiet(t, 400);
  t.assert(/confirm/.test(await t.eval('beckyChess.dialog() || ""')), 'confirm before tossing the game in progress');
  await t.eval(`beckyChess.clickDialog('Keep grilling')`);
  await quiet(t, 300);
  await t.eval('beckyChess.back()');
  await quiet(t, 400);
  s = await t.eval('beckyChess.getState()');
  t.assert(s.history.length === 2, 'game kept');
  await doublePress(t, click, screen);
}

// a closing dialog or card used to take a second press: "Seconds?" twice swapped sides twice (so not at
// all), "Let's Grill!" twice started two games
async function doublePress(t, click, screen) {
  const dbl = async (sel) => {
    const r = await t.eval(`beckyChess.rectOf(${JSON.stringify(sel)})`);
    t.assert(!!r, `found ${sel}`);
    if (!r) return;
    await t.click(r.x, r.y);
    await t.click(r.x, r.y);
  };
  const countGames = `(() => { const c = beckyChess.controller; c.__games = 0; if (!c.__counted) { c.__counted = true; const f = c.newGame.bind(c); c.newGame = (o) => { c.__games++; return f(o); }; } return true; })()`;
  t.log('# Double presses on a closing dialog or card act once');
  await t.reload(BASE + '&fast');
  for (let i = 0; i < 100 && await t.eval('beckyChess.titlePhase()') !== 'ready'; i++) await t.sleep(100);
  await click('.fire-btn');
  await quiet(t, 500);
  await click('[data-menu="ai"]');
  await quiet(t, 500);
  await click('[data-side="r"]');
  await t.eval(countGames);
  const toasts0 = await t.eval(`document.querySelectorAll('.toast').length`);
  await dbl('[data-start]');
  await t.sleep(800);
  await t.eval('beckyChess.waitIdle(8000)');
  const games = await t.eval('beckyChess.controller.__games');
  const toasts = (await t.eval(`document.querySelectorAll('.toast').length`)) - toasts0;
  t.assert(games === 1 && toasts === 1, `a double press on "Let's Grill!" starts one game (${games} games, ${toasts} coin-flip toasts)`);
  t.assert(await screen() === null, 'and the setup card is gone');
  // "Seconds?" after a checkmate: the rematch swaps sides once
  await t.eval(`beckyChess.loadFEN('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', { mode: 'ai', level: 1, human: 'w' })`);
  await t.eval(`beckyChess.move('d1d8')`);
  for (let i = 0; i < 40 && !/gameover/.test(await t.eval('beckyChess.dialog() || ""')); i++) await t.sleep(100);
  t.assert(/gameover/.test(await t.eval('beckyChess.dialog() || ""')), 'game over dialog');
  await quiet(t, 400);
  await t.eval(countGames);
  await dbl('.dialog-buttons .act.primary');
  await t.sleep(800);
  const st = await t.eval('beckyChess.getState()');
  const n = await t.eval('beckyChess.controller.__games');
  t.assert(n === 1 && st.human === 'b', `a double press on "Seconds?" rematches once, sides swapped (${n} rematches, human ${st.human})`);
  await t.eval('beckyChess.waitIdle(8000)');
  await passThrough(t, screen);
}

// a second press 30 ms into a close lands on the closing backdrop, never on the HUD or board behind it
// (the backdrop used to go inert at once, so presses fell through to what was under it)
const PD_LOG = `(() => { window.__pd = []; if (!window.__pdOn) { window.__pdOn = true; window.addEventListener('pointerdown', (e) => { const el = e.target; window.__pd.push({ el: el.id || String(el.className?.baseVal ?? el.className ?? el.tagName), backdrop: !!el.closest?.('.dialog-backdrop.closing, .card-screen.closing'), behind: !!el.closest?.('#stage, .hud') }); }, true); } return true; })()`;
async function passThrough(t, screen) {
  const btn = (b) => ({ button: 'left', buttons: b, clickCount: 1 });
  const twice = async (sel) => {
    const r = await t.eval(`beckyChess.rectOf(${JSON.stringify(sel)})`);
    t.assert(!!r, `found ${sel}`);
    if (!r) return null;
    await t.eval(PD_LOG);
    await t.click(r.x, r.y);
    await t.sleep(30);
    await t.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, ...btn(1) });
    await t.sleep(40);
    await t.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, ...btn(0) });
    await t.sleep(400);
    return t.eval('window.__pd');
  };
  const landed = (pd) => pd?.[1] ? `${pd[1].el}${pd[1].behind ? ' (behind)' : ''}` : 'none';
  t.log('# A second press during a close lands on the closing backdrop');
  // promotion picker: pick, then press again
  await t.eval(`beckyChess.loadFEN('7k/P7/8/8/8/8/8/K7 w - - 0 1', { mode: '2p' })`);
  await t.sleep(700);
  await t.eval(`beckyChess.tap('a7'), true`);
  await t.eval(`(beckyChess.tap('a8'), true)`);
  for (let i = 0; i < 30 && !/promo/.test(await t.eval('beckyChess.dialog() || ""')); i++) await t.sleep(100);
  await t.sleep(400);
  let pd = await twice('[data-promo="q"]');
  t.assert(pd?.length === 2 && pd[1].backdrop && !pd[1].behind, `promotion picker: the second press lands on the closing backdrop (${landed(pd)})`);
  t.assert(/^Q6k/.test((await t.eval('beckyChess.getState()')).fen || ''), 'and the pawn promoted once, to a Queen');
  await t.eval('beckyChess.waitIdle(8000)');
  // a card over the game: closing Rules doesn't let the second press through to the HUD or board
  await t.eval(`beckyChess.openScreen('rules')`);
  await t.sleep(600);
  t.assert(await screen() === 'rules', 'rules card open over the game');
  pd = await twice('.card-rules .card-close');
  t.assert(pd?.length === 2 && pd[1].backdrop && !pd[1].behind, `card close: the second press lands on the closing card's backdrop (${landed(pd)})`);
  t.assert(await screen() === null, `and the card closed (top: ${await screen()})`);
  // a card over a card: the second press on the closing Rules backdrop doesn't also close Setup under it
  await t.eval(`beckyChess.openScreen('setup')`);
  await t.sleep(500);
  await t.eval(`beckyChess.openScreen('rules')`);
  await t.sleep(600);
  const bd = await t.eval(`(() => { const r = document.querySelector('.card-rules').getBoundingClientRect(); return { x: Math.max(4, r.left / 2), y: innerHeight / 2 }; })()`);
  await t.eval(PD_LOG);
  await t.click(bd.x, bd.y);
  await t.sleep(30);
  await t.click(bd.x, bd.y);
  await t.sleep(400);
  t.assert(await screen() === 'setup', `two presses on the Rules backdrop close Rules only (top: ${await screen()})`);
  await t.eval('beckyChess.back()');
  await t.sleep(400);
}
