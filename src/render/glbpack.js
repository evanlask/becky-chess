// Embedded models. build.mjs zstd-compresses each GLB and stores it base64 in an inert
// <script type="application/octet-stream" id="glb-NAME" data-size="N"> block, so the JS bundle carries only a handle:
//   import piecesGlb from '../assets/pieces.glb';  // -> packedGlb('pieces', size, sha256)
// handle.bytes() resolves to the exact GLB bytes. Normally glbstart.js (inlined before this bundle) has already
// sent every block to the unpack worker; without it, or if the worker fails, the model decodes here.
import { unpack } from './glbcodec.js';

/** Per-model stats for the debug status: packed/raw size, where and how long it decoded, when it was decoded
 * (`done`) and handed over (`at`, page ms), hash check. */
export const glbReport = {};

const WATCHDOG_MS = 15000; // a worker that never answers: decode here instead
const nextTask = () => new Promise((r) => setTimeout(r, 0));

async function load(h) {
  const r = (glbReport[h.id] = { size: h.size });
  const job = globalThis.__glbUnpack?.jobs.get(h.id);
  let b64 = null;
  if (job) {
    r.packed = job.b64?.length;
    let timer;
    try {
      const out = await Promise.race([job.promise, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('unpack worker timed out')), WATCHDOG_MS); })]);
      Object.assign(r, { where: 'worker', ms: +out.ms.toFixed(1), done: Math.round(out.done), at: Math.round(out.at) });
      return out.bytes;
    } catch (err) {
      job.done = true; // ignore a late answer
      r.fallback = String(err?.message || err);
      b64 = job.b64;
      job.b64 = null;
    } finally {
      clearTimeout(timer);
    }
  }
  if (b64 == null) {
    const el = document.getElementById('glb-' + h.id);
    if (!el) throw new Error(`missing packed model glb-${h.id}`);
    b64 = el.textContent;
    el.remove();
  }
  r.packed = b64.length;
  await nextTask(); // one model per task, so the page can paint between them
  const t0 = performance.now();
  const bytes = unpack(b64, h.size);
  Object.assign(r, { where: 'main', ms: +(performance.now() - t0).toFixed(1), at: Math.round(performance.now()) });
  return bytes;
}

/** Called by the build's per-GLB stub module. */
export function packedGlb(id, size, sha256) {
  let promise = null;
  return {
    id,
    size,
    sha256,
    /** @returns {Promise<Uint8Array>} the GLB bytes (decoded once) */
    bytes() { return (promise ||= load(this)); },
  };
}

/** Start every model now (they decode in this order); a no-op for models already in the worker. */
export function unpackGlbs(list) {
  glbReport.startMs = globalThis.__glbUnpack ? +globalThis.__glbUnpack.startMs.toFixed(1) : 0;
  for (const h of list) if (h?.bytes) h.bytes().catch(() => {}); // errors surface again where the bytes are awaited
}

/** Debug: SHA-256 of each decoded model against the build-time hash ('ok' / 'MISMATCH' / 'n/a'). */
export async function verifyGlbs(list) {
  for (const h of list) {
    if (!h?.bytes) continue;
    try {
      const d = await crypto.subtle.digest('SHA-256', await h.bytes());
      const hex = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
      glbReport[h.id].sha = hex === h.sha256 ? 'ok' : 'MISMATCH';
    } catch {
      if (glbReport[h.id]) glbReport[h.id].sha = 'n/a';
    }
  }
  return glbReport;
}
