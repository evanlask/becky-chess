// Packed models (build.mjs + src/render/glbcodec.js): the runtime decoder gives back the exact GLB bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { decodeBase64, unpack } from '../src/render/glbcodec.js';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

test('fallback base64 decoder matches Buffer for every padding case', () => {
  for (let n = 0; n < 70; n++) {
    const raw = crypto.randomBytes(n);
    assert.deepEqual(Buffer.from(decodeBase64(raw.toString('base64'))), raw, `length ${n}`);
  }
});

test('zstd -> base64 -> unpack round-trips every model byte for byte', () => {
  for (const name of ['block', 'pieces', 'kitchen']) {
    const raw = fs.readFileSync(`${root}assets/${name}.glb`);
    const b64 = zlib.zstdCompressSync(raw, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 19 } }).toString('base64');
    assert.equal(sha(unpack(b64, raw.length)), sha(raw), name);
  }
});

// The built page (BUILD_HTML, default dist/becky-chess.html next to the repo root) must carry the same bytes
// as assets/ and the hash its stub embeds. Skipped when there is no build or it was built with model overrides.
test('built HTML: every packed model decodes to its build-time hash', (t) => {
  const file = process.env.BUILD_HTML || `${root}dist/becky-chess.html`;
  if (!fs.existsSync(file)) return t.skip(`no build at ${file}`);
  const html = fs.readFileSync(file, 'utf8');
  const blocks = [...html.matchAll(/<script type="application\/octet-stream" id="glb-([a-z0-9-]+)">([^<]*)<\/script>/g)];
  if (!blocks.length) return t.skip('build has no packed models');
  for (const [, id, b64] of blocks) {
    const m = html.match(new RegExp(`\\("${id}",\\s*(\\d+),\\s*"([0-9a-f]{64})"\\)`));
    assert.ok(m, `stub for ${id}`);
    assert.equal(sha(unpack(b64, +m[1])), m[2], id);
  }
});
