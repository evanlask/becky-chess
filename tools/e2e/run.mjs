#!/usr/bin/env node
// Becky Chess: parallel e2e runner. Launches N headless Chromes (one profile each), spreads the suites
// across them (the phone suite is split by size), prints a compact summary and exits non-zero on any
// failure. No dependencies; drives each suite through tools/cdp.mjs `run`.
//
//   node tools/e2e/run.mjs                 routine: every suite, phone at 4 representative sizes
//   node tools/e2e/run.mjs --full          before shipping: phone at all 10 sizes
//   options:
//     --html <path|url>   page under test, a debug build (default $E2E_HTML or dist/becky-chess.debug.html, root-relative)
//     --release-html <p>  release page for the `release` job (default $RELEASE_HTML, else --html without .debug;
//                         the job is skipped when there is none)
//     --workers <n>       parallel Chromes (default $E2E_WORKERS, else min(8, cpus / 2), fewer on a busy machine)
//     --port <p>          first debugging port; workers use p .. p+n-1 (default $E2E_PORT or 9380)
//     --only a,b          just these suites (phone, or phone@390x844 for one size)
//     --sizes a,b         phone sizes (overrides routine/full)
//     --repeat <n>        run the whole set n times (flake hunting)
//     --timeout <s>       per-job limit (default 300)
//     --retries <n>       rerun a failed job alone up to n times; a pass there is reported FLAKY (default 1, 0 = strict)
//     --logs <dir>        per-job logs (default .e2e-logs/ in the repo root)
//     --headed            visible windows instead of headless
//   env: CHROME_PATH (Chrome/Chromium binary; found automatically on macOS, Linux and Windows)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ROOT, urlOf } from './_env.mjs';
import { chromeBinary, chromeFlags } from '../chrome.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CDP = path.join(ROOT, 'tools', 'cdp.mjs');

// ---------------------------------------------------------------- options
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i < 0 ? d : argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true; };
const FULL = !!opt('full', false);
// the suites drive the game through window.beckyChess, which only the debug build has (build.mjs --debug);
// the `release` job loads the release build next to it and checks it plays without the hook
const HTML = String(opt('html', process.env.E2E_HTML || 'dist/becky-chess.debug.html'));
const RELEASE_HTML = String(opt('release-html', process.env.RELEASE_HTML || '')) || (/\.debug\.html$/.test(HTML) ? HTML.replace(/\.debug\.html$/, '.html') : '');
// default: half the cores, at most 8, fewer when other work already loads the machine (touch flicks and
// frame-timed blends in the suites miss their windows on a starved renderer)
const AUTO_WORKERS = Math.max(4, Math.min(8, Math.floor(os.cpus().length / 2), Math.floor((os.cpus().length - os.loadavg()[0]) / 1.5)));
const WORKERS = Math.max(1, Number(opt('workers', process.env.E2E_WORKERS || AUTO_WORKERS)));
const PORT0 = Number(opt('port', process.env.E2E_PORT || 9380));
const REPEAT = Number(opt('repeat', 1));
const RETRIES = Number(opt('retries', 1));
const TIMEOUT = Number(opt('timeout', 300)) * 1000;
const LOGS = path.resolve(ROOT, String(opt('logs', '.e2e-logs')));
const HEADED = !!opt('headed', false);
const ROUTINE_SIZES = ['375x667', '390x844', '844x390', '768x1024'];
const ALL_SIZES = ['360x780', '375x667', '390x844', '430x932', '667x375', '844x390', '932x430', '768x1024', '820x1180', '1180x820'];
const SIZES = opt('sizes', null) ? String(opt('sizes')).split(',') : FULL ? ALL_SIZES : ROUTINE_SIZES;
// rough seconds per job on an idle machine, for longest-first scheduling (the real order is a queue)
const EST = { release: 20, idles: 60, fxgame: 50, races: 45, phone: 45, fx: 30, layout: 25, screens: 20, endings: 15, slice: 15, picking: 12 };
const SUITES = ['release', 'slice', 'layout', 'screens', 'picking', 'fx', 'fxgame', 'endings', 'idles', 'races', 'phone'];

let jobs = [];
for (const s of SUITES) {
  if (s === 'phone') for (const z of SIZES) jobs.push({ name: `phone@${z}`, suite: 'phone', env: { PHONE_SIZES: z } });
  // idles is the longest suite: its two halves (each boots its own page) run side by side
  else if (s === 'idles') for (const p of ['1', '2']) jobs.push({ name: `idles@${p}`, suite: 'idles', env: { IDLE_PART: p } });
  else if (s === 'release') { if (RELEASE_HTML) jobs.push({ name: s, suite: s, env: { RELEASE_HTML } }); }
  else jobs.push({ name: s, suite: s, env: {} });
}
const only = opt('only', null);
if (only) {
  const want = String(only).split(',');
  jobs = jobs.filter((j) => want.includes(j.name) || want.includes(j.suite));
  for (const w of want) if (/^phone@/.test(w) && !jobs.some((j) => j.name === w)) jobs.push({ name: w, suite: 'phone', env: { PHONE_SIZES: w.slice(6) } });
}
if (!jobs.length) { console.error('run: no suites selected'); process.exit(2); }
jobs.sort((a, b) => (EST[b.suite] ?? 30) - (EST[a.suite] ?? 30));

// ---------------------------------------------------------------- Chrome
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = async (port) => { try { return (await fetch(`http://127.0.0.1:${port}/json/version`)).ok; } catch { return false; } };

async function launch(port) {
  if (await alive(port)) throw new Error(`port ${port} is already in use; pick another --port`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `becky-e2e-${port}-`));
  const flags = [...chromeFlags({ profile, port, headless: !HEADED }), 'about:blank'];
  const proc = spawn(chromeBinary(), flags, { stdio: 'ignore' });
  for (let i = 0; i < 80; i++) { if (await alive(port)) return { port, profile, proc }; await sleep(250); }
  proc.kill();
  throw new Error('Chrome did not come up on port ' + port);
}

async function shutdown(b) {
  if (b.proc.exitCode === null) {
    const gone = new Promise((r) => { b.proc.once('exit', r); setTimeout(r, 3000); });
    try { b.proc.kill(); } catch {}
    await gone;
  }
  try { fs.rmSync(b.profile, { recursive: true, force: true }); } catch {}
}

// ---------------------------------------------------------------- jobs
function cdp(port, args, env = {}, timeoutMs = 60000, logFile = null) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CDP, ...args], { cwd: ROOT, env: { ...process.env, ...env, CDP_PORT: String(port) } });
    let out = '';
    const log = logFile ? fs.createWriteStream(logFile) : null;
    const on = (d) => { out += d; log?.write(d); };
    p.stdout.on('data', on); p.stderr.on('data', on);
    const timer = setTimeout(() => { out += `\n  ERROR job timed out after ${timeoutMs / 1000} s\n`; log?.write(`\n  ERROR job timed out\n`); p.kill('SIGKILL'); }, timeoutMs);
    p.on('close', (code) => { clearTimeout(timer); log?.end(); resolve({ code, out }); });
  });
}

const PAGE = urlOf(HTML);
const TAB = ':'; // each Chrome has one tab; every URL contains ':'

function parse(out) {
  const n = (re) => Number(out.match(re)?.[1] ?? 0);
  const run = out.match(/^run: (OK|(\d+) failure\(s\), (\d+) console error\/warning\(s\))$/m);
  return {
    ok: !!run && run[1] === 'OK',
    finished: !!run,
    asserts: (out.match(/^\s+ok\s{2}/gm) || []).length,
    failed: (out.match(/^\s+(FAIL|ERROR)\b.*$/gm) || []).map((s) => s.trim()),
    consoleErr: run && run[3] ? Number(run[3]) : 0,
    exceptions: n(/^exceptions: (\d+)$/m),
  };
}

async function runJob(b, job, round, tag = '') {
  // every suite starts from a clean profile state (settings in localStorage), whatever ran before it
  await cdp(b.port, ['eval', 'try { localStorage.clear(); sessionStorage.clear() } catch {}; 1', '--tab', TAB]);
  const t0 = Date.now();
  const log = path.join(LOGS, `${round > 1 ? `r${round}-` : ''}${tag}${job.name.replace('@', '-')}.log`);
  const suite = path.join(HERE, `${job.suite}.mjs`);
  const r = await cdp(b.port, ['run', suite, '--tab', TAB], { E2E_HTML: HTML, ...job.env }, TIMEOUT, log);
  const p = parse(r.out);
  return { ...job, round, port: b.port, secs: (Date.now() - t0) / 1000, ...p, ok: p.ok && r.code === 0, log };
}

// ---------------------------------------------------------------- main
fs.mkdirSync(LOGS, { recursive: true });
const browsers = [];
const cleanup = () => Promise.all(browsers.splice(0).map(shutdown));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await cleanup(); process.exit(130); });

const T0 = Date.now();
const results = [];
let failed = false;
try {
  const n = Math.min(WORKERS, jobs.length);
  // refuse busy ports before starting anything (they may be someone else's Chrome)
  for (let i = 0; i < n; i++) if (await alive(PORT0 + i)) throw new Error(`port ${PORT0 + i} is already in use; pick another --port`);
  await Promise.all(Array.from({ length: n }, async (_, i) => browsers.push(await launch(PORT0 + i))));
  await Promise.all(browsers.map((b) => cdp(b.port, ['open', `${PAGE}?debug=1&fast`, '--tab', TAB, '--wait', '0'])));
  if (os.loadavg()[0] > os.cpus().length * 0.75) console.log(`e2e: note, the machine is already busy (load average ${os.loadavg()[0].toFixed(1)} on ${os.cpus().length} cores); timing-sensitive checks may need their retry`);
  console.log(`e2e: ${jobs.length} job(s) x ${REPEAT} on ${n} headless Chrome(s), ports ${PORT0}-${PORT0 + n - 1}, ${FULL ? 'full' : 'routine'} (phone ${SIZES.length} size(s)), page ${HTML}${jobs.some((j) => j.suite === 'release') ? `, release ${RELEASE_HTML}` : ' (no release page: release job skipped)'}`);
  for (let round = 1; round <= REPEAT; round++) {
    const R0 = Date.now();
    const queue = [...jobs];
    const mine = [];
    await Promise.all(browsers.map(async (b) => {
      for (let job; (job = queue.shift());) {
        const r = await runJob(b, job, round);
        mine.push(r);
        console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.name.padEnd(16)} ${r.secs.toFixed(1).padStart(6)} s  :${r.port}`);
      }
    }));
    // a job that failed while sharing the machine reruns alone (nothing else running); passing then marks
    // it FLAKY (listed, not fatal), failing again is a real failure. --retries 0 makes every failure fatal.
    for (const r of mine.filter((x) => !x.ok)) {
      for (let k = 0; k < RETRIES && !r.ok; k++) {
        const again = await runJob(browsers[0], r, round, `retry${k + 1}-`);
        console.log(`  ${again.ok ? 'ok  ' : 'FAIL'} ${r.name.padEnd(16)} ${again.secs.toFixed(1).padStart(6)} s  :${again.port} (retry alone)`);
        if (again.ok) Object.assign(r, { flaky: true, ok: true, retrySecs: again.secs });
        else r.log = again.log;
      }
    }
    results.push(...mine);
    const order = (r) => SUITES.indexOf(r.suite) * 100 + Math.max(0, SIZES.indexOf(r.name.slice(6)));
    mine.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
    console.log(`\n${REPEAT > 1 ? `round ${round}: ` : ''}suite             result     secs  asserts  console  exceptions`);
    for (const r of mine) {
      console.log(`${r.name.padEnd(17)} ${(r.flaky ? 'FLAKY' : r.ok ? 'OK' : 'FAIL').padEnd(6)} ${r.secs.toFixed(1).padStart(8)} ${String(r.asserts).padStart(8)} ${String(r.consoleErr).padStart(8)} ${String(r.exceptions).padStart(11)}`);
      if (r.flaky) console.log(`    failed in parallel (${r.failed.slice(0, 3).join(' | ').slice(0, 200)}), passed alone in ${r.retrySecs.toFixed(1)} s; log: ${path.relative(ROOT, r.log)}`);
      if (!r.ok) {
        failed = true;
        for (const f of r.failed.slice(0, 8)) console.log('    ' + f.slice(0, 220));
        if (!r.finished) console.log('    (no run: line; the suite crashed or timed out)');
        console.log('    log: ' + path.relative(ROOT, r.log));
      }
    }
    const work = mine.reduce((s, r) => s + r.secs, 0);
    console.log(`wall ${((Date.now() - R0) / 1000).toFixed(1)} s (suite time ${work.toFixed(0)} s), ${mine.filter((r) => r.ok).length}/${mine.length} OK${mine.some((r) => r.flaky) ? `, ${mine.filter((r) => r.flaky).length} flaky` : ''}, load average ${os.loadavg()[0].toFixed(1)} on ${os.cpus().length} cores`);
  }
} catch (err) {
  failed = true;
  console.error('run:', err.message);
} finally {
  await cleanup();
}
console.log(`e2e: ${failed ? 'FAILED' : 'all green'} in ${((Date.now() - T0) / 1000).toFixed(1)} s; logs in ${path.relative(ROOT, LOGS) || '.'}`);
process.exit(failed ? 1 : 0);
