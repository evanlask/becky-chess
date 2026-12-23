// Becky Chess build: bundles everything into ONE offline HTML file.
//   node build.mjs            release build: dist/becky-chess.html (minified; what GitHub Pages ships)
//   node build.mjs --debug    debug build: dist/becky-chess.debug.html (minified; same code, __DEV__ = true)
//   node build.mjs --dev      debug build, unminified + inline sourcemaps
//   node build.mjs --watch    debug build, rebuilt on change
// The debug build adds the window.beckyChess hook (src/debug/), the debug and ?fxlab panels, stand-in pieces
// and every URL flag (?debug ?noworker ?tier= …). The release build defines
// __DEV__ = false so the minifier drops all of that, ignores the URL, and is checked below (esbuild metafile)
// to carry no dev-only module; tools/verify-dist.mjs also scans the page for dev markers.
// Env: BUILD_OUT, PIECES_GLB / KITCHEN_GLB / BLOCK_GLB (model overrides).
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { decompress as zstdDecompress } from 'fzstd';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
const WATCH = args.has('--watch');
const DEV = args.has('--dev');
const DEBUG_BUILD = DEV || WATCH || args.has('--debug'); // __DEV__
// BUILD_OUT=dist/other.html writes elsewhere (e.g. to build a variant without overwriting dist/)
const OUT_FILE = process.env.BUILD_OUT ? path.resolve(root, process.env.BUILD_OUT) : path.join(root, 'dist', DEBUG_BUILD ? 'becky-chess.debug.html' : 'becky-chess.html');
const TEMPLATE = path.join(root, 'src', 'index.html');
const MAX_BYTES = 10 * 1024 * 1024;

const workerEntry = path.join(root, 'src', 'engine', 'worker.js');

const LICENSES = `<!--
  Becky Chess — "Wiener Takes All".
  Third-party software and fonts bundled in this file:
   * three.js — MIT License — Copyright © 2010-2026 three.js authors
   * meshoptimizer decoder — MIT License — Copyright (c) 2016-2026 Arseny Kapoulkine
   * fzstd — MIT License — Copyright (c) 2020 Arjun Barrett
   * Fredoka — SIL Open Font License 1.1 — Copyright 2016 The Fredoka Project Authors
   * Pacifico — SIL Open Font License 1.1 — Copyright 2018 The Pacifico Project Authors
   * Luckiest Guy — Apache License 2.0 — Copyright Astigmatic (AOETI)
  Full license texts: https://opensource.org/licenses/MIT · https://openfontlicense.org · https://www.apache.org/licenses/LICENSE-2.0
-->`;

function fmt(n) { return (n / 1024).toFixed(1) + ' KB'; }

function assertSafeInline(label, code) {
  if (/<\/script/i.test(code)) throw new Error(`${label} contains "</script" — would break inline embedding`);
  if (code.includes('<!--')) throw new Error(`${label} contains "<!--" — would break inline embedding`);
}

// Modules that only the debug build may contain. The release build fails if any of them reaches its output.
const DEV_ONLY = [/^src\/debug\//, /^src\/render\/fx\/lab\.js$/, /^src\/pieces\/standins\.js$/];
function checkReleaseInputs(metafile) {
  const bad = [];
  for (const [out, o] of Object.entries(metafile.outputs)) {
    for (const [inp, info] of Object.entries(o.inputs)) {
      if (info.bytesInOutput > 0 && DEV_ONLY.some((re) => re.test(inp.replace(/\\/g, '/')))) bad.push(`${inp} (${info.bytesInOutput} B in ${path.basename(out)})`);
    }
  }
  if (bad.length) throw new Error('release bundle contains dev-only modules: ' + bad.join(', '));
}

function assemble(result) {
  if (!DEBUG_BUILD) checkReleaseInputs(result.metafile);
  const outs = result.outputFiles || [];
  const pick = (suffix) => outs.find((f) => f.path.endsWith(suffix));
  const mainJs = pick(`${path.sep}main.js`);
  const workerJs = pick(`${path.sep}worker.js`);
  const mainCss = pick(`${path.sep}main.css`);
  const unpackJs = pick(`${path.sep}glbunpack.js`);
  const startJs = pick(`${path.sep}glbstart.js`);
  if (!mainJs || !workerJs || !unpackJs || !startJs) throw new Error('missing esbuild outputs: ' + outs.map((o) => o.path).join(', '));

  const js = mainJs.text;
  const wjs = workerJs.text;
  const css = mainCss ? mainCss.text : '';
  assertSafeInline('main.js', js);
  assertSafeInline('worker.js', wjs);
  assertSafeInline('glbunpack.js', unpackJs.text);
  assertSafeInline('glbstart.js', startJs.text);
  const ORDER = ['block', 'pieces', 'kitchen']; // decode order (the worker takes them one by one)
  const ids = [...packed.keys()].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
  for (const id of ids) assertSafeInline(`glb-${id}`, packed.get(id).b64);
  if (/<\/style/i.test(css)) throw new Error('CSS contains "</style"');

  let html = fs.readFileSync(TEMPLATE, 'utf8');
  const inject = (marker, content) => {
    if (!html.includes(marker)) throw new Error(`template missing ${marker}`);
    html = html.replace(marker, () => content); // function replacer: no $& surprises
  };
  inject('<!--INJECT:LICENSES-->', LICENSES);
  // the model unpacker (inert) and the script that starts its worker, first thing in <head> (see glbstart.js)
  inject('<!--INJECT:UNPACK-->', `<script type="text/js-worker" id="glb-unpack-src">${unpackJs.text}</script>\n<script>${startJs.text}</script>`);
  inject('/*INJECT:CSS*/', css);
  // inert data blocks (never run as JS): the engine worker and the packed models; then the one-liner that hands
  // the models to the unpack worker before the main bundle starts compiling
  inject('<!--INJECT:WORKER-->', `<script type="text/js-worker" id="engine-worker-src">${wjs}</script>\n`
    + ids.map((id) => `<script type="application/octet-stream" id="glb-${id}" data-size="${packed.get(id).raw}">${packed.get(id).b64}</script>\n`).join('')
    + '<script>self.__glbUnpack&&__glbUnpack.post()</script>');
  inject('<!--INJECT:MAIN-->', `<script>${js}</script>`);

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, html);
  const bytes = Buffer.byteLength(html);
  const models = ids.map((id) => `${id} ${fmt(packed.get(id).raw)}→${fmt(packed.get(id).b64.length)}`).join(', ');
  const line = `[build] ${DEBUG_BUILD ? 'debug' : 'release'} ${path.relative(root, OUT_FILE)} ${fmt(bytes)}  (js ${fmt(js.length)}, worker ${fmt(wjs.length)}, unpack ${fmt(unpackJs.text.length)}, css ${fmt(css.length)}; models ${models})`;
  console.log(line);
  if (bytes > MAX_BYTES) throw new Error(`output ${fmt(bytes)} exceeds budget ${fmt(MAX_BYTES)}`);
}

const assemblePlugin = {
  name: 'assemble-single-html',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length) { console.error(`[build] ${result.errors.length} error(s); output not written`); return; }
      try { assemble(result); } catch (err) { console.error('[build] FAILED:', err.message); if (!WATCH) process.exitCode = 1; }
    });
  },
};


// Swap in other model files without touching assets/ (to try a new export in the game):
//   PIECES_GLB=/path/to/pieces.glb BUILD_OUT=dist/try-pieces.html node build.mjs
const GLB_OVERRIDES = { 'pieces.glb': process.env.PIECES_GLB, 'kitchen.glb': process.env.KITCHEN_GLB, 'block.glb': process.env.BLOCK_GLB };
const glbOverridePlugin = {
  name: 'glb-override',
  setup(b) {
    b.onResolve({ filter: /\.glb$/ }, (args) => {
      const o = GLB_OVERRIDES[path.basename(args.path)];
      if (!o) return undefined;
      const abs = path.resolve(root, o);
      if (!fs.existsSync(abs)) throw new Error(`model override not found: ${abs}`);
      console.log(`[build] using ${path.relative(root, abs)} for ${path.basename(args.path)}`);
      return { path: abs, pluginData: { id: path.basename(args.path, '.glb') } };
    });
  },
};

// Models stay out of the JS: each GLB is zstd-compressed (both teams share sculpts, which zstd's window
// catches) and embedded base64 in an inert <script type="application/octet-stream" id="glb-NAME"> block.
// The import becomes a stub handle (src/render/glbpack.js) that decodes it at runtime with fzstd.
// The packed form is decoded here too, with the same decoder, and must match the raw file byte for byte.
const packed = new Map(); // id -> { b64, raw, sha256 }
const packCache = new Map(); // file -> { mtimeMs, size, entry } (watch rebuilds)
function packGlb(file) {
  const st = fs.statSync(file);
  const hit = packCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.entry;
  const raw = fs.readFileSync(file);
  const z = zlib.zstdCompressSync(raw, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 19 } });
  const back = zstdDecompress(new Uint8Array(z.buffer, z.byteOffset, z.byteLength));
  if (!Buffer.from(back.buffer, back.byteOffset, back.byteLength).equals(raw)) throw new Error(`zstd round trip changed ${file}`);
  const entry = { b64: z.toString('base64'), raw: raw.length, sha256: crypto.createHash('sha256').update(raw).digest('hex') };
  packCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, entry });
  return entry;
}
const glbPackPlugin = {
  name: 'glb-pack',
  setup(b) {
    if (typeof zlib.zstdCompressSync !== 'function') throw new Error('zstd needs Node >= 23.8 (zlib.zstdCompressSync)');
    b.onStart(() => packed.clear());
    b.onLoad({ filter: /\.glb$/ }, (args) => {
      const id = args.pluginData?.id || path.basename(args.path, '.glb');
      if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`model name ${id} must be [a-z0-9-]`);
      const prev = packed.get(id);
      const entry = packGlb(args.path);
      if (prev && prev !== entry) throw new Error(`two different models named ${id}.glb`);
      packed.set(id, entry);
      return {
        contents: `import { packedGlb } from './src/render/glbpack.js';\nexport default packedGlb(${JSON.stringify(id)}, ${entry.raw}, ${JSON.stringify(entry.sha256)});\n`,
        resolveDir: root,
        loader: 'js',
        watchFiles: [args.path],
      };
    });
  },
};

const ctx = await esbuild.context({
  absWorkingDir: root,
  entryPoints: { main: 'src/main.js', worker: path.relative(root, workerEntry), glbunpack: 'src/render/glbunpack.worker.js', glbstart: 'src/render/glbstart.js' },
  outdir: 'dist/.parts',
  bundle: true,
  format: 'iife',
  target: 'es2022',
  platform: 'browser',
  minify: !DEV,
  sourcemap: DEV ? 'inline' : false,
  legalComments: DEV ? 'inline' : 'eof',
  charset: 'utf8',
  write: false,
  metafile: true,
  logLevel: 'warning',
  loader: { '.woff2': 'dataurl', '.png': 'dataurl', '.svg': 'text' },
  define: { __DEV__: String(DEBUG_BUILD), __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  plugins: [glbOverridePlugin, glbPackPlugin, assemblePlugin],
});

if (WATCH) {
  await ctx.watch();
  fs.watch(TEMPLATE, () => ctx.rebuild().catch(() => {}));
  console.log('[build] watching for changes…');
} else {
  await ctx.rebuild();
  await ctx.dispose();
}
