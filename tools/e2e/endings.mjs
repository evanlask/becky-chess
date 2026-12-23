// E2E: every way a game can end reaches the right dialog, with real clicks where a button is involved.
// Run: npm run e2e -- --only endings
import { pageUrl, quiet, until, loaded } from './_env.mjs';
const BASE = pageUrl() + '?debug=1&fast';

export default async function endings(t) {
  const dialogText = () => t.eval(`document.querySelector('.dialog')?.textContent.replace(/\\s+/g, ' ').trim() || ''`);
  const click = async (sel) => {
    const r = await t.eval(`beckyChess.rectOf(${JSON.stringify(sel)})`);
    t.assert(!!r, `found ${sel}`);
    if (r) await t.click(r.x, r.y);
  };
  const clickText = async (text) => {
    const ok = await t.eval(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.offsetParent && x.textContent.trim() === ${JSON.stringify(text)});
      if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    t.assert(!!ok, `button "${text}"`);
    if (ok) await t.click(ok.x, ok.y);
  };
  const ending = async (label, fen, moves, mode, expect) => {
    t.log(`# ${label}`);
    await t.eval(`beckyChess.loadFEN(${JSON.stringify(fen)}, { mode: '${mode}' })`);
    for (const m of moves) await t.eval(`beckyChess.move('${m}')`);
    const s = await t.eval('beckyChess.waitIdle(10000)');
    await t.sleep(700);
    const txt = await dialogText();
    t.assert(s.status.over && s.status.reason === expect.reason, `${label}: game over by ${s.status.reason}`);
    t.assert(expect.text.test(txt), `${label}: dialog says "${txt.slice(0, 90)}"`);
    await t.shot(`.shots/end-${expect.reason}.png`, 1200);
    return s;
  };

  await t.reload(`${BASE}&mode=2p`);
  await loaded(t, 2200);
  await ending('Stalemate', '7k/4Q3/6K1/8/8/8/8/8 w - - 0 1', ['e7f7'], '2p', { reason: 'stalemate', text: /soggy/i });
  await ending('Threefold repetition', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8'], '2p', { reason: 'threefold', text: /third night/i });
  await ending('50-move rule', '8/8/8/4k3/8/8/4K3/4R3 w - - 99 80', ['e1d1'], '2p', { reason: 'fifty-move', text: /grill went cold/i });
  await ending('Insufficient material', '8/8/8/4k3/8/8/3nK3/8 w - - 0 1', ['e2d2'], '2p', { reason: 'insufficient-material', text: /not enough meat/i });
  await ending('Checkmate (2-player)', '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', ['d1d8'], '2p', { reason: 'checkmate', text: /takes all|wiener/i });

  t.log('# Seconds? (rematch swaps sides in 2-player)');
  await clickText('Seconds?');
  let s = await t.eval('beckyChess.waitIdle(10000)');
  t.assert(!s.status.over && s.history.length === 0 && !(await t.eval('beckyChess.dialog()')), 'rematch started fresh');

  t.log('# Split the Bun (2-player draw by agreement)');
  for (const m of ['e2e4', 'e7e5']) await t.eval(`beckyChess.move('${m}')`);
  await t.eval('beckyChess.waitIdle(8000)');
  await click('[data-act="draw"]');
  await quiet(t, 400);
  t.log('   offer:', (await dialogText()).slice(0, 80));
  const accept = await t.eval(`[...document.querySelectorAll('.dialog button')].map((b) => b.textContent.trim())`);
  t.log('   buttons:', accept.join(' | '));
  await clickText(accept[0]);
  s = await t.eval('beckyChess.waitIdle(8000)');
  await until(t, `/gameover/.test(beckyChess.dialog() || "") && !document.querySelector(".closing")`, 500);
  t.assert(s.result && /agreed/.test(JSON.stringify(s.result)), `draw agreed (${JSON.stringify(s.result)})`);
  t.assert(/split the bun/i.test(await dialogText()), 'draw dialog: Split the Bun');

  t.log('# Throw in the Napkin (resign vs the AI)');
  await t.reload(`${BASE}&level=1`);
  await loaded(t, 2200);
  await t.eval(`beckyChess.move('e2e4')`);
  s = await t.eval('beckyChess.waitIdle(15000)');
  await click('[data-act="resign"]');
  await quiet(t, 400);
  t.assert(/defeat to a sausage/i.test(await dialogText()), 'resign asks first');
  await clickText('I’m stuffed');
  s = await t.eval('beckyChess.waitIdle(8000)');
  await until(t, `/gameover/.test(beckyChess.dialog() || "") && !document.querySelector(".closing")`, 500);
  t.assert(s.result && /resign/.test(JSON.stringify(s.result)), `resigned (${JSON.stringify(s.result)})`);
  t.assert(/napkin/i.test(await dialogText()), `resign dialog: "${(await dialogText()).slice(0, 80)}"`);
  await clickText('Admire the Carnage');
  await quiet(t, 400);
  t.assert(!(await t.eval('beckyChess.dialog()')), 'Admire the Carnage closes the dialog');
}
