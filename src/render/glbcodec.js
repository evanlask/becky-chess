// Packed-model codec, shared by the main thread and the unpack worker: base64 text -> zstd frame -> GLB bytes.
// build.mjs writes the packed form (see glbpack.js); fzstd (MIT) is the decoder.
import { decompress } from 'fzstd';

let table = null;
/** Plain base64 (no whitespace, = padding) for browsers without Uint8Array.fromBase64. */
export function decodeBase64(s) {
  if (!table) {
    table = new Uint8Array(128);
    const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    for (let i = 0; i < 64; i++) table[abc.charCodeAt(i)] = i;
  }
  const n = s.length;
  const pad = (s.charCodeAt(n - 1) === 61) + (s.charCodeAt(n - 2) === 61);
  const out = new Uint8Array(((n * 3) >> 2) - pad);
  let o = 0;
  let i = 0;
  for (const full = n - (pad ? 4 : 0); i < full; i += 4) {
    const v = (table[s.charCodeAt(i)] << 18) | (table[s.charCodeAt(i + 1)] << 12) | (table[s.charCodeAt(i + 2)] << 6) | table[s.charCodeAt(i + 3)];
    out[o++] = v >> 16;
    out[o++] = (v >> 8) & 255;
    out[o++] = v & 255;
  }
  if (pad) {
    const v = (table[s.charCodeAt(i)] << 18) | (table[s.charCodeAt(i + 1)] << 12) | (table[s.charCodeAt(i + 2)] << 6);
    out[o++] = v >> 16;
    if (pad === 1) out[o++] = (v >> 8) & 255;
  }
  return out;
}

export const fromBase64 = typeof Uint8Array.fromBase64 === 'function' ? (s) => Uint8Array.fromBase64(s) : decodeBase64;

/** @param {string} b64 packed text @param {number} size raw GLB byte length @returns {Uint8Array} */
export function unpack(b64, size) {
  const bytes = decompress(fromBase64(b64));
  if (bytes.length !== size) throw new Error(`unpacked ${bytes.length} bytes, expected ${size}`);
  return bytes;
}
