// Minimal Chrome DevTools Protocol client for the trailer renderer (global WebSocket, Node 22+).
// Talks to the trailer's own headless Chrome on TRAILER_CDP_PORT (default 9392).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromeBinary, chromeFlags } from '../../tools/chrome.mjs';

export const PORT = Number(process.env.TRAILER_CDP_PORT || 9392);
const HOST = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let started = null; // the Chrome this process spawned

async function alive() {
  try { const r = await fetch(HOST + '/json/version'); return r.ok; } catch { return false; }
}

/** Start the trailer Chrome if it isn't up (headless, own profile in the OS temp dir). */
export async function ensureChrome() {
  if (await alive()) return false;
  const profile = path.join(os.tmpdir(), `becky-chess-chrome-${PORT}`);
  fs.mkdirSync(profile, { recursive: true });
  const flags = [...chromeFlags({ profile, port: PORT, size: '1920,1080' }), '--hide-scrollbars', 'about:blank'];
  // spawned directly so Chrome inherits the renderer's priority: `nice -n 10 node trailer/render.mjs`
  // keeps the whole capture polite to anything else timing the GPU
  started = spawn(chromeBinary(), flags, { stdio: 'ignore', detached: true });
  started.unref();
  for (let i = 0; i < 60; i++) { await sleep(250); if (await alive()) return true; }
  throw new Error('Chrome did not come up on ' + PORT);
}

/** Kill only the Chrome on our port: the one we spawned, else (from a later run) found by its flag. */
export function killChrome() {
  if (started) { try { started.kill(); } catch { /* gone */ } started = null; return; }
  if (process.platform === 'win32') return;
  try {
    const out = execFileSync('pgrep', ['-f', `remote-debugging-port=${PORT}`], { encoding: 'utf8' });
    for (const pid of out.split(/\s+/).filter(Boolean)) { try { process.kill(Number(pid)); } catch { /* gone */ } }
  } catch { /* none */ }
}

export class Tab {
  static async open() {
    const r = await fetch(`${HOST}/json/new?about:blank`, { method: 'PUT' });
    const info = await r.json();
    const t = new Tab(info);
    await t.connect();
    return t;
  }
  constructor(info) { this.info = info; this.id = 0; this.pending = new Map(); this.handlers = new Map(); this.logs = []; }
  connect() {
    return new Promise((res, rej) => {
      const ws = this.ws = new WebSocket(this.info.webSocketDebuggerUrl);
      ws.onopen = () => res();
      ws.onerror = (e) => rej(e);
      ws.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message + (msg.error.data ? ': ' + msg.error.data : '')));
          else resolve(msg.result);
        } else if (msg.method) {
          for (const h of this.handlers.get(msg.method) || []) h(msg.params);
        }
      };
    });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  /** Evaluate an expression (awaits promises), return its JSON value; page exceptions throw. */
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error('page: ' + (d.exception?.description || d.text));
    }
    return r.result.value;
  }
  async close() {
    try { await this.send('Page.navigate', { url: 'about:blank' }); } catch { /* ignore */ }
    try { await fetch(`${HOST}/json/close/${this.info.id}`); } catch { /* ignore */ }
    try { this.ws.close(); } catch { /* ignore */ }
  }
}
