#!/usr/bin/env node
// Offline guarantee for the deliverable: the built HTML must load nothing from the network.
// Static scan (CI runs it after the build; the E2E acceptance suite does the live offline check):
//   • markup outside <script>/<style>: every src/href/srcset/poster/action is data:, blob: or #
//   • CSS: every url() is data:, and there is no @import
//   • scripts: no fetch/import/Worker/WebSocket/etc. aimed at an http(s)/ws(s) URL
//   • no local file paths (/Users/…, C:\Users\…) baked into the file
//   • size under the 10 MB budget
//   • release build only: no dev code (the window.beckyChess hook, the debug / fxlab panels, URL flags);
//     build.mjs --debug pages (*.debug.html, or --debug) skip this check
// Usage: node tools/verify-dist.mjs [dist/becky-chess.html] [--debug]
import { readFileSync, statSync } from 'node:fs';

const argv = process.argv.slice(2);
const file = argv.find((a) => !a.startsWith('--')) || 'dist/becky-chess.html';
const DEBUG_PAGE = argv.includes('--debug') || /\.debug\.html$/.test(file);
const html = readFileSync(file, 'utf8');
const bytes = statSync(file).size;
const LIMIT = 10 * 1024 * 1024;
const problems = [];
const short = (s) => (s.length > 90 ? `${s.slice(0, 90)}…` : s);
const LOCAL = /^(data:|blob:|#|javascript:void|about:blank)/i;

if (bytes > LIMIT) problems.push(`file is ${(bytes / 1048576).toFixed(2)} MB (budget 10 MB)`);

const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]);
const markup = html
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '<script></script>')
  .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '<style></style>')
  .replace(/<!--[\s\S]*?-->/g, '');

// 1) markup attributes
for (const m of markup.matchAll(/\s(src|href|srcset|poster|action|formaction|background)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
  const v = (m[3] ?? m[4] ?? m[5] ?? '').trim();
  if (v && !LOCAL.test(v)) problems.push(`markup ${m[1]}="${short(v)}"`);
}

// 2) CSS
for (const css of styles) {
  for (const m of css.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi)) {
    if (!LOCAL.test(m[2].trim())) problems.push(`css url(${short(m[2])})`);
  }
  if (/@import\b/i.test(css)) problems.push('css @import');
}

// 3) scripts: remote loads by literal URL
const REMOTE = /\b(fetch|import|importScripts|Worker|SharedWorker|EventSource|WebSocket|sendBeacon|open)\s*\(\s*[`'"](?:https?:|wss?:)?\/\/[^`'"]+/g;
const SRC_ASSIGN = /\.(src|href)\s*=\s*[`'"](?:https?:)?\/\/[^`'"]+/g;
for (const js of scripts) {
  for (const m of js.matchAll(REMOTE)) problems.push(`script ${short(m[0])}`);
  for (const m of js.matchAll(SRC_ASSIGN)) problems.push(`script ${short(m[0])}`);
}

// 4) local paths
for (const m of html.matchAll(/(?:file:\/\/)?\/Users\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\Users\\[^\\"'\s]+/g)) {
  problems.push(`local path ${short(m[0])}`);
  if (problems.length > 40) break;
}

// 5) release build: no dev markers. The debug hook, the panels and every URL flag sit behind __DEV__ (build.mjs),
//    so none of their names, and no URL reading at all, may reach the release page. ("beckyChess.settings.v1" is
//    the settings key in localStorage, not the hook.)
if (!DEBUG_PAGE) {
  const js = scripts.join('\n');
  const DEV_MARKERS = [
    /beckyChess(?!\.settings\.v1)/, /__beckyIdles/, /fxlab|fxLab|fx-lab/, /debug-panel/, /BECKY CHESS · debug/,
    /URLSearchParams/, /location\.search/,
    /\b(?:nokitchen|nofx|nogovernor|noworker|nowebgl|nobench|nomusic|nopost|nounpackworker|ppolar)\b/,
    // (not level / side: Settings.get reads those keys)
    /\.(?:has|get)\(\s*["'`](?:debug|fast|play|mode|fen|tier|scale|tm|exposure|shadow|doze|bench|gallery)["'`]/,
  ];
  for (const re of DEV_MARKERS) {
    const m = js.match(re) || markup.match(re);
    if (m) problems.push(`dev marker ${re} in release page: …${short(js.slice(Math.max(0, m.index - 40), m.index + 50))}…`);
  }
}

const mb = (bytes / 1048576).toFixed(2);
if (problems.length) {
  console.error(`verify-dist: ${file} (${mb} MB) FAILED`);
  for (const p of problems.slice(0, 40)) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`verify-dist: ${file} OK (${mb} MB, ${scripts.length} inline scripts, ${styles.length} styles, no external loads${DEBUG_PAGE ? '; debug page, dev-marker scan skipped' : ', no dev markers'})`);
