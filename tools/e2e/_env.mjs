// Shared paths for the e2e suites: the repo root (found from this file, not hard-coded) and the page
// under test. Env:
//   E2E_ROOT   repo root (default: the nearest parent directory holding tools/cdp.mjs)
//   E2E_HTML   page under test for every suite: a path relative to the root, an absolute path, or a
//              file:/http(s): URL (default dist/becky-chess.debug.html: the suites need the debug build's
//              window.beckyChess hook). A suite's own variable (SCREENS_HTML, PHONE_HTML, IDLE_HTML, FX_HTML,
//              RELEASE_HTML) wins over it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function findRoot() {
  if (process.env.E2E_ROOT) return path.resolve(process.env.E2E_ROOT);
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (fs.existsSync(path.join(dir, 'tools', 'cdp.mjs'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) throw new Error('e2e: repo root not found (no tools/cdp.mjs above ' + fileURLToPath(import.meta.url) + '); set E2E_ROOT');
    dir = up;
  }
}

/** Repo root, with a trailing slash. */
export const ROOT = findRoot() + path.sep;

/** file:// (or http) URL of a page, no query string. `spec` is a root-relative path, an absolute path or a URL. */
export function urlOf(spec) {
  if (/^(file|https?):/i.test(spec)) return spec;
  return pathToFileURL(path.resolve(ROOT, spec)).href;
}

/** URL of the page under test: process.env[suiteVar] || E2E_HTML || dist/becky-chess.debug.html. */
export function pageUrl(suiteVar) {
  return urlOf((suiteVar && process.env[suiteVar]) || process.env.E2E_HTML || 'dist/becky-chess.debug.html');
}

// ---------------------------------------------------------------- event waits (instead of fixed sleeps)
// Each takes the old fixed sleep as its ceiling, so a wait is never longer than the sleep it replaces and,
// if its condition never comes true, behaves exactly like that sleep.

/** In-page: nothing is moving. No finite CSS animation/transition running, no closing dialog or card
 *  still in the DOM, no piece animating, no camera swing / slot glide / orbit or zoom easing. */
export const QUIET_JS = `(() => {
  if (document.querySelector('.closing')) return false;
  for (const a of document.getAnimations()) if (a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming?.().endTime)) return false;
  const w = window.beckyChess?.world;
  if (!w?.rig) return true;
  if (w.busy) return false;
  const r = w.rig, e = 2e-3;
  if (r.swing || r.slotGoal) return false;
  if (!r.attract && Math.abs(r.az - r.goal.az) > e) return false;
  return Math.abs(r.polar - r.goal.polar) <= e && Math.abs(r.zoom - r.goal.zoom) <= e;
})()`;

const FRAMES_JS = (n) => `new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`;

/** Poll `js` (in-page, truthy = done) every `every` ms, for at most `max` ms. Resolves with the last value. */
export async function until(t, js, max, every = 50) {
  const t0 = Date.now();
  for (;;) {
    const v = await t.eval(js);
    if (v || Date.now() - t0 >= max) return v;
    await t.sleep(Math.min(every, Math.max(0, max - (Date.now() - t0))));
  }
}

/** Replaces `t.sleep(max)` that waited for UI / camera / piece motion to finish: two frames (so the last
 *  input's transitions have started), then until QUIET_JS holds on two polls in a row. */
export async function quiet(t, max) {
  const t0 = Date.now();
  await Promise.race([t.eval(FRAMES_JS(2)), t.sleep(max)]);
  let streak = 0;
  while (Date.now() - t0 < max) {
    streak = (await t.eval(QUIET_JS)) ? streak + 1 : 0;
    if (streak >= 2) return true;
    await t.sleep(Math.min(40, Math.max(0, max - (Date.now() - t0))));
  }
  return false;
}

/** Replaces `t.sleep(max)` right after a reload: until the boot finished (status().phase ready or error),
 *  three rendered frames, then quiet() for what is left of `max`. */
export async function loaded(t, max) {
  const t0 = Date.now();
  await until(t, `(() => { const p = window.beckyChess?.status?.().phase; return p === 'ready' || p === 'error'; })()`, max);
  const left = () => Math.max(0, max - (Date.now() - t0));
  await Promise.race([t.eval(FRAMES_JS(3)), t.sleep(left())]);
  if (left() > 0) await quiet(t, left());
}
