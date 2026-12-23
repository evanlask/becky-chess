#!/usr/bin/env node
// Becky Chess: a small Chrome DevTools Protocol driver. Starts (or reuses) a Chrome with its own profile
// on CDP_PORT and drives one tab in it; tools/e2e/run.mjs runs every suite through `run`.
//
//   node tools/cdp.mjs launch                    start Chrome on CDP_PORT if nothing answers there
//   node tools/cdp.mjs tabs                      list open tabs
//   node tools/cdp.mjs open <url> [opts]         navigate a tab; report network, console, exceptions
//        --tab <substr>   pick the tab whose URL contains substr (default: file name of <url>)
//        --wait <ms>      settle time after the load event (default 2500)
//        --eval <js>      evaluate after settling (awaits promises; prints JSON)
//        --shot <file>    screenshot after settling      --max <px>  downscale longest side (default 1400)
//        --viewport WxH   emulate a viewport (DPR 2) for the duration of this command
//        --new            always open a fresh tab
//   node tools/cdp.mjs eval <js> [--tab s]       evaluate in a tab, print JSON
//   node tools/cdp.mjs logs [--tab s]            console + browser log since the last navigation
//   node tools/cdp.mjs shot <file> [--tab s] [--max px] [--viewport WxH] [--wait ms]
//   node tools/cdp.mjs close --tab <substr>
//   node tools/cdp.mjs quit                      close the whole Chrome on CDP_PORT
//   node tools/cdp.mjs run <script.mjs> [--tab s] (see cmdRun)
// Without --tab, eval/logs/shot/close/run use the first tab whose URL contains "becky-chess".
// Env: CDP_PORT (default 9333), CDP_PROFILE (default <os temp>/becky-chess-chrome-<port>), CDP_HEADLESS=1,
//      CHROME_PATH (Chrome/Chromium binary; found automatically on macOS, Linux and Windows).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromeBinary, chromeFlags } from './chrome.mjs';

const PORT = Number(process.env.CDP_PORT || 9333);
const HOST = `http://127.0.0.1:${PORT}`;
// one profile per port, so several Chromes can run side by side (CDP_PORT=9350 CDP_HEADLESS=1 … launch)
const PROFILE = process.env.CDP_PROFILE || path.join(os.tmpdir(), `becky-chess-chrome-${PORT}`);
const HEADLESS = process.env.CDP_HEADLESS === '1';
const DEFAULT_TAB = 'becky-chess'; // matches becky-chess.html and becky-chess.debug.html

// ---------------------------------------------------------------- args
const argv = process.argv.slice(2);
const cmd = argv.shift();
const positional = [];
const opts = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) opts[k] = true;
    else { opts[k] = next; i++; }
  } else positional.push(a);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function http(pathname, method = 'GET') {
  const res = await fetch(HOST + pathname, { method });
  if (!res.ok) throw new Error(`${method} ${pathname} -> ${res.status}`);
  return res.json();
}

async function alive() {
  try { await http('/json/version'); return true; } catch { return false; }
}

// ---------------------------------------------------------------- CDP session
class Session {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.seq = 0; this.pending = new Map(); this.listeners = new Set(); }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error('websocket error connecting to ' + this.wsUrl));
    });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}${msg.error.data ? ' (' + msg.error.data + ')' : ''}`));
        else p.resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.listeners) fn(msg.method, msg.params);
      }
    };
    return this;
  }
  send(method, params = {}) {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, method }));
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  waitFor(method, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { off(); reject(new Error('timeout waiting for ' + method)); }, timeoutMs);
      const off = this.on((m, p) => { if (m === method) { clearTimeout(t); off(); resolve(p); } });
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

async function pages() {
  return (await http('/json/list')).filter((t) => t.type === 'page');
}

async function findTab(key) {
  const list = await pages();
  return list.find((t) => t.url.includes(key)) || null;
}

async function newTab() {
  return http('/json/new?about:blank', 'PUT');
}

async function attach(target) {
  return new Session(target.webSocketDebuggerUrl).connect();
}

async function evaluate(s, expression) {
  const r = await s.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error('eval threw: ' + (d.exception?.description || d.text));
  }
  return r.result.value;
}

async function setViewport(s, spec, { mobile = false, dpr = 2 } = {}) {
  if (!spec) return;
  const [w, h] = String(spec).split('x').map(Number);
  await s.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile });
  await sleep(700);
}

async function screenshot(s, file, max) {
  await s.send('Page.bringToFront');
  await evaluate(s, 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  // downscale in Chrome: clip the viewport (CSS px) with a scale so its longest side is at most `max` pixels
  const [w, h, dpr] = await evaluate(s, '[innerWidth, innerHeight, devicePixelRatio]');
  const limit = Number(max || 1400);
  const scale = limit > 0 ? Math.min(1, limit / (Math.max(w, h) * dpr)) : 1;
  const { data } = await s.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale } });
  const png = Buffer.from(data, 'base64');
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, png);
  return `${file} (${png.readUInt32BE(16)}x${png.readUInt32BE(20)})`; // IHDR width, height
}

function argText(a) {
  if (a.type === 'string') return a.value;
  if (a.value !== undefined) return JSON.stringify(a.value);
  return a.unserializableValue || a.description || a.type;
}

function shortUrl(u) {
  if (u.startsWith('data:')) return u.slice(0, u.indexOf(',') > 0 ? Math.min(u.indexOf(','), 48) : 48) + '…';
  return u.length > 140 ? u.slice(0, 137) + '…' : u;
}

function collect(s) {
  const out = { console: [], exceptions: [], log: [], net: new Map() };
  s.on((m, p) => {
    if (m === 'Runtime.consoleAPICalled') out.console.push(`[${p.type}] ${p.args.map(argText).join(' ')}`);
    else if (m === 'Runtime.exceptionThrown') {
      const d = p.exceptionDetails;
      out.exceptions.push((d.exception?.description || d.text).split('\n').slice(0, 4).join(' | '));
    } else if (m === 'Log.entryAdded') {
      const e = p.entry;
      out.log.push(`[${e.level}/${e.source}] ${e.text}${e.url ? ' @' + shortUrl(e.url) : ''}`);
    } else if (m === 'Network.requestWillBeSent') {
      out.net.set(p.requestId, { url: p.request.url, type: p.type, status: '…' });
    } else if (m === 'Network.responseReceived') {
      const r = out.net.get(p.requestId); if (r) r.status = p.response.status;
    } else if (m === 'Network.loadingFailed') {
      const r = out.net.get(p.requestId); if (r) r.status = 'FAILED ' + p.errorText + (p.blockedReason ? ' ' + p.blockedReason : '');
    }
  });
  return out;
}

function report(out) {
  const net = [...out.net.values()];
  const external = net.filter((r) => /^(https?|wss?):/i.test(r.url));
  const lines = [];
  lines.push(`network: ${net.length} request(s), external: ${external.length}`);
  for (const r of net) lines.push(`  ${r.status} ${r.type || ''} ${shortUrl(r.url)}`);
  lines.push(`console: ${out.console.length}`); for (const c of out.console) lines.push('  ' + c);
  lines.push(`exceptions: ${out.exceptions.length}`); for (const e of out.exceptions) lines.push('  ' + e);
  lines.push(`browser log: ${out.log.length}`); for (const l of out.log) lines.push('  ' + l);
  return lines.join('\n');
}

function printValue(v) {
  console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
}

// ---------------------------------------------------------------- commands
async function cmdLaunch() {
  if (await alive()) { console.log('Chrome already running on', PORT); return; }
  fs.mkdirSync(PROFILE, { recursive: true });
  const flags = [...chromeFlags({ profile: PROFILE, port: PORT, headless: HEADLESS }), 'about:blank'];
  spawn(chromeBinary(), flags, { stdio: 'ignore', detached: true }).unref();
  for (let i = 0; i < 40; i++) { if (await alive()) { console.log('Chrome up on', PORT); return; } await sleep(250); }
  throw new Error('Chrome did not come up on port ' + PORT);
}

async function cmdTabs() {
  for (const t of await pages()) console.log(`${t.id.slice(0, 8)}  ${shortUrl(t.url)}  — ${t.title}`);
}

async function cmdOpen(url) {
  if (!url) throw new Error('open <url>');
  const key = opts.tab || path.basename(new URL(url).pathname) || url;
  let target = opts.new ? null : (await findTab(key)) || (await findTab('about:blank'));
  if (!target) target = await newTab();
  const s = await attach(target);
  const out = collect(s);
  await Promise.all(['Page.enable', 'Runtime.enable', 'Log.enable', 'Network.enable'].map((m) => s.send(m)));
  await sleep(150); // enabling replays the previous page's messages; drop them
  out.console.length = 0; out.exceptions.length = 0; out.log.length = 0; out.net.clear();
  await s.send('Page.bringToFront');
  await setViewport(s, opts.viewport);
  const t0 = Date.now();
  const loaded = s.waitFor('Page.loadEventFired', 30000);
  const nav = await s.send('Page.navigate', { url });
  if (nav.errorText) throw new Error('navigate: ' + nav.errorText);
  await loaded;
  const loadMs = Date.now() - t0;
  await sleep(Number(opts.wait ?? 2500));
  console.log(`== ${url}  (load event ${loadMs} ms)`);
  console.log(report(out));
  if (opts.eval) { console.log('eval:'); printValue(await evaluate(s, opts.eval)); }
  if (opts.shot) console.log('shot:', await screenshot(s, opts.shot, opts.max));
  s.close();
}

async function tabOrDie() {
  const key = opts.tab || DEFAULT_TAB;
  const t = await findTab(key);
  if (!t) throw new Error(`no tab matching "${key}"`);
  return t;
}

async function cmdEval(js) {
  const s = await attach(await tabOrDie());
  try { printValue(await evaluate(s, js)); } finally { s.close(); }
}

async function cmdLogs() {
  const s = await attach(await tabOrDie());
  const out = collect(s);
  await Promise.all(['Runtime.enable', 'Log.enable'].map((m) => s.send(m)));
  await sleep(400);
  console.log(report({ ...out, net: new Map() }));
  s.close();
}

async function cmdShot(file) {
  if (!file) throw new Error('shot <file>');
  const s = await attach(await tabOrDie());
  await s.send('Page.enable');
  await setViewport(s, opts.viewport);
  if (opts.wait) await sleep(Number(opts.wait));
  console.log(await screenshot(s, file, opts.max));
  s.close();
}

async function cmdClose() {
  const t = await tabOrDie();
  await http('/json/close/' + t.id);
  console.log('closed', shortUrl(t.url));
}

/** Real mouse input (Chrome turns it into pointer events). */
function mouse(s) {
  const at = async (type, x, y, extra = {}) => s.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra });
  return {
    async click(x, y) {
      await at('mouseMoved', x, y, { button: 'none' });
      await at('mousePressed', x, y, { buttons: 1, clickCount: 1 });
      await sleep(40);
      await at('mouseReleased', x, y, { buttons: 0, clickCount: 1 });
    },
    async move(x, y) { await at('mouseMoved', x, y, { button: 'none' }); },
    async drag(x1, y1, x2, y2, steps = 12, ms = 160) {
      await at('mouseMoved', x1, y1, { button: 'none' });
      await at('mousePressed', x1, y1, { buttons: 1, clickCount: 1 });
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        await at('mouseMoved', x1 + (x2 - x1) * u, y1 + (y2 - y1) * u, { buttons: 1 });
        await sleep(ms / steps);
      }
      await at('mouseReleased', x2, y2, { buttons: 0, clickCount: 1 });
    },
    async wheel(x, y, deltaX, deltaY, modifiers = 0) {
      await s.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY, modifiers });
    },
  };
}

// node tools/cdp.mjs run <script.mjs> [--tab s]   script: export default async (t) => {...}
//   t.eval(js) t.click(x,y) t.drag(x1,y1,x2,y2,steps) t.move(x,y) t.wheel(x,y,dx,dy,mods) t.shot(file,max)
//   t.sleep(ms) t.log(...) t.assert(cond, msg) t.send(method, params) t.reload(url?) t.viewport('WxH'|null, {touch, mobile, dpr}) t.type(text) t.offline(bool)
//   Console errors/exceptions are reported at the end.
async function cmdRun(file) {
  if (!file) throw new Error('run <script.mjs>');
  const mod = await import(path.resolve(file));
  const s = await attach(await tabOrDie());
  const out = collect(s);
  await Promise.all(['Page.enable', 'Runtime.enable', 'Log.enable'].map((m) => s.send(m)));
  await sleep(150);
  out.console.length = 0; out.exceptions.length = 0; out.log.length = 0;
  await s.send('Page.bringToFront');
  const m = mouse(s);
  let failures = 0;
  const t = {
    ...m,
    eval: (js) => evaluate(s, js),
    send: (method, params) => s.send(method, params), // raw CDP, e.g. Input.dispatchTouchEvent for touch tests
    sleep,
    log: (...a) => console.log(...a),
    assert(cond, msg) { if (!cond) { failures++; console.log('  FAIL', msg); } else console.log('  ok  ', msg); },
    shot: (f, max) => screenshot(s, f, max ?? 1400),
    /** Emulate the network going offline (true) or back online (false). */
    async offline(on) {
      await s.send('Network.enable');
      await s.send('Network.emulateNetworkConditions', { offline: !!on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    },
    /** Type printable text as real key presses (keydown/keypress/keyup per character). */
    async type(text) {
      for (const ch of text) {
        const code = /[a-z]/i.test(ch) ? 'Key' + ch.toUpperCase() : undefined;
        await s.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, code, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
        await s.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
        await sleep(40);
      }
    },
    /** Emulate a viewport ('WxH', DPR 2 by default); null clears the override. Phones: { touch: true, mobile: true, dpr: 3 }. */
    async viewport(spec, { touch = false, mobile = false, dpr = 2 } = {}) {
      if (!spec) {
        await s.send('Emulation.clearDeviceMetricsOverride');
        await s.send('Emulation.setTouchEmulationEnabled', { enabled: false });
        await sleep(500);
        return;
      }
      await setViewport(s, spec, { mobile, dpr });
      await s.send('Emulation.setTouchEmulationEnabled', { enabled: !!touch, maxTouchPoints: touch ? 5 : 1 });
    },
    async reload(url) {
      const loaded = s.waitFor('Page.loadEventFired', 30000);
      if (url) await s.send('Page.navigate', { url }); else await s.send('Page.reload', { ignoreCache: true });
      await loaded;
      await sleep(300);
      out.console.length = 0; out.exceptions.length = 0; out.log.length = 0;
    },
  };
  try {
    await mod.default(t);
  } catch (err) {
    failures++;
    console.log('  ERROR', err.stack || err.message);
  }
  await s.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  console.log(report({ ...out, net: new Map() }));
  const errs = out.exceptions.length + out.console.filter((c) => /^\[(error|warning|warn|assert)\]/.test(c)).length;
  console.log(failures || errs ? `run: ${failures} failure(s), ${errs} console error/warning(s)` : 'run: OK');
  s.close();
  if (failures || errs) process.exitCode = 1;
}

async function cmdQuit() {
  const s = await new Session((await http('/json/version')).webSocketDebuggerUrl).connect();
  await s.send('Browser.close').catch(() => {});
  s.close();
  console.log('Chrome on', PORT, 'closed');
}

const commands = { quit: cmdQuit, launch: cmdLaunch, tabs: cmdTabs, open: cmdOpen, eval: cmdEval, logs: cmdLogs, shot: cmdShot, close: cmdClose, run: cmdRun };
if (!commands[cmd]) { console.error('usage: node tools/cdp.mjs launch|tabs|open|eval|logs|shot|close|run|quit …'); process.exit(2); }
if (cmd !== 'launch' && !(await alive())) { console.error(`no Chrome on port ${PORT}; run: node tools/cdp.mjs launch`); process.exit(3); }
try { await commands[cmd](positional[0]); process.exit(process.exitCode || 0); } catch (err) { console.error('cdp:', err.message); process.exit(1); }
