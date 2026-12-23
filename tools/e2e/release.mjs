// E2E: release-build smoke check, without the debug hook. The release page (build.mjs without --debug) must
// ignore every URL flag, carry no window.beckyChess, and still play: title -> Grill the Computer ->
// Team Ketchup -> Let's Grill!, by real mouse clicks on the DOM, until the computer's first move lands on
// the receipt, with no console errors or exceptions (cdp.mjs run reports those and fails the run).
// Env: RELEASE_HTML (the runner passes the release page), else E2E_HTML, else dist/becky-chess.html.
import { pageUrl } from './_env.mjs';
const BASE = pageUrl('RELEASE_HTML');

export default async function release(t) {
  // flags that would skip the title, swap in the stub engine path and speed everything up in a debug build
  await t.reload(`${BASE}?debug=1&fast&noworker&fxlab&mode=2p&tier=lite`);

  /** Waits until `js` (an expression) is truthy in the page; returns its value or null after `ms`. */
  const until = async (js, ms) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await t.eval(js);
      if (v || Date.now() > end) return v || null;
      await t.sleep(100);
    }
  };
  /** Center of the first visible, enabled button whose text contains `text`, in CSS pixels. */
  const button = (text, scope = 'document') => until(`(() => {
    for (const b of ${scope}.querySelectorAll('button')) {
      const r = b.getBoundingClientRect();
      if (!b.disabled && r.width > 0 && r.height > 0 && b.textContent.includes(${JSON.stringify(text)})
        && getComputedStyle(b).visibility !== 'hidden') return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    return null;
  })()`, 20000);
  const press = async (text, label) => {
    const p = await button(text);
    t.assert(!!p, `${label}: "${text}" is on screen`);
    if (!p) return false;
    await t.sleep(400); // let the screen's entrance transition finish
    const q = (await button(text)) || p;
    await t.click(q.x, q.y);
    return true;
  };

  t.assert(await t.eval('typeof window.beckyChess === "undefined"'), 'no window.beckyChess (the URL asked for ?debug=1)');
  t.assert(await t.eval('typeof window.fxLab === "undefined" && !document.getElementById("fx-lab") && !document.querySelector(".debug-panel")'), 'no fxlab or debug panel');

  // the title waits for the models; then the URL's ?mode=2p must not have skipped it
  const ready = await until('document.querySelector(".title-screen")?.dataset.phase === "ready"', 60000);
  t.assert(!!ready, 'title screen ready (the URL\'s ?mode= did not skip it)');
  if (!(await press('Fire up the grill!', 'title'))) return;
  if (!(await press('Grill the Computer', 'menu'))) return;
  if (!(await press('Team Ketchup', 'setup'))) return;
  if (!(await press('Let’s Grill!', 'setup'))) return;

  // Mustard (the computer) opens: its move appears as the first receipt row. Without ?fast the opening
  // wave and the move animation take a few seconds.
  const row = await until('document.querySelector(".receipt-rows")?.textContent.trim() || ""', 45000);
  t.assert(!!row, `the computer's first move is on the receipt (${JSON.stringify(row)})`);
  t.assert(await t.eval('typeof window.beckyChess === "undefined" && typeof window.__beckyIdles === "undefined"'), 'still no debug hook after a game started');
}
