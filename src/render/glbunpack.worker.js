// Unpack worker: decodes packed models off the main thread (built as its own bundle, embedded by build.mjs
// as <script type="text/js-worker" id="glb-unpack-src">). Message in {id, b64, size}; out {id, bytes, ms, done (epoch ms)} or {id, error}.
import { unpack } from './glbcodec.js';

self.onmessage = (e) => {
  const { id, b64, size } = e.data;
  try {
    const t0 = performance.now();
    const bytes = unpack(b64, size);
    self.postMessage({ id, bytes, ms: performance.now() - t0, done: performance.timeOrigin + performance.now() }, [bytes.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
