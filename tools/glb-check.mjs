// Inspect and budget-check GLB files produced by the Blender pipeline (PieceAsset contract).
// Usage: node tools/glb-check.mjs [file.glb ...]   (default: every assets/*.glb)
//        node tools/glb-check.mjs --json file.glb   (dump the glTF JSON chunk)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const dumpJson = args.includes('--json');
let files = args.filter((a) => !a.startsWith('--'));
if (!files.length) {
  const dir = path.join(root, 'assets');
  files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.glb')).map((f) => path.join(dir, f)) : [];
}

// Budgets: triangles and draw calls (primitives) per piece root.
const PIECE_BUDGETS = {
  K: { tris: 15000, draws: 2 }, Q: { tris: 16800, draws: 2 },  // the Queen's beehive needs the extra triangles
  B: { tris: 12000, draws: 2 }, N: { tris: 12000, draws: 2 },
  R: { tris: 10000, draws: 2 }, P: { tris: 6000, draws: 2 },
  C: { tris: 8000, draws: 2 }, D: { tris: 3000, draws: 2 },
};
const MAX_FILE_BYTES = { 'pieces.glb': 4_500_000, 'kitchen.glb': 3_500_000, 'block.glb': 200_000 };
const ROOT_RE = /^([KQBNRPCD])_(mustard|ketchup)$/;

function readGlb(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a GLB`);
  const jsonLen = buf.readUInt32LE(12);
  return { json: JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')), bytes: buf.length };
}

const count = (json, idx) => (idx == null ? 0 : json.accessors[idx].count);

function meshStats(json, meshIdx) {
  const mesh = json.meshes[meshIdx];
  let tris = 0;
  const attrs = new Set();
  for (const p of mesh.primitives) {
    const n = p.indices != null ? count(json, p.indices) : count(json, p.attributes.POSITION);
    if ((p.mode ?? 4) === 4) tris += n / 3;
    Object.keys(p.attributes).forEach((a) => attrs.add(a));
  }
  return { tris, draws: mesh.primitives.length, attrs };
}

function walk(json, nodeIdx, visit, depth = 0) {
  const node = json.nodes[nodeIdx];
  visit(node, nodeIdx, depth);
  for (const c of node.children || []) walk(json, c, visit, depth + 1);
}

let failures = 0;
for (const file of files) {
  const { json, bytes } = readGlb(file);
  if (dumpJson) { console.log(JSON.stringify(json, null, 1)); process.exit(0); }
  const base = path.basename(file);
  console.log(`\n${base}: ${(bytes / 1024).toFixed(1)} KB, ${json.nodes?.length ?? 0} nodes, ${json.meshes?.length ?? 0} meshes, ` +
    `${json.materials?.length ?? 0} materials, ${json.images?.length ?? 0} images, ${json.skins?.length ?? 0} skins, ` +
    `ext: ${(json.extensionsUsed || []).join(', ') || '-'}`);
  if (MAX_FILE_BYTES[base] && bytes > MAX_FILE_BYTES[base]) { console.log(`  FAIL file size > ${MAX_FILE_BYTES[base]}`); failures++; }
  const scene = json.scenes[json.scene ?? 0];
  let total = 0;
  for (const rootIdx of scene.nodes) {
    const rootNode = json.nodes[rootIdx];
    let tris = 0, draws = 0, skinned = 0;
    const attrs = new Set();
    const sockets = [];
    const bones = new Set();
    for (const s of json.skins || []) for (const j of s.joints) bones.add(j);
    const boneNames = [];
    walk(json, rootIdx, (n, idx) => {
      if (n.mesh != null) {
        const st = meshStats(json, n.mesh);
        tris += st.tris; draws += st.draws;
        st.attrs.forEach((a) => attrs.add(a));
        if (n.skin != null) skinned++;
      }
      if (n.name?.startsWith('socket_')) sockets.push({ name: n.name.replace(/__.*$/, ''), extras: n.extras || {} });
      if (bones.has(idx)) boneNames.push(n.name);
    });
    total += tris;
    const m = ROOT_RE.exec(rootNode.name || '');
    const problems = [];
    if (m) {
      const b = PIECE_BUDGETS[m[1]];
      if (tris > b.tris) problems.push(`tris ${tris} > ${b.tris}`);
      if (draws > b.draws) problems.push(`draws ${draws} > ${b.draws}`);
      if (!attrs.has('_AO')) problems.push('no _AO');
      if (!attrs.has('COLOR_0')) problems.push('no COLOR_0');
      if (!skinned && m[1] !== 'D') problems.push('not skinned');
      if (m[1] !== 'D') for (const want of ['root', 'body']) if (!boneNames.some((n) => n === want || n.startsWith(want + '_') || n.startsWith(want + '.'))) problems.push(`no bone ${want}`);
      if (m[1] !== 'D') {
        for (const eye of ['socket_eye_L', 'socket_eye_R']) {
          const s = sockets.find((x) => x.name === eye);
          if (!s) problems.push(`missing ${eye}`);
          else if (!(s.extras.eye_radius > 0) || !s.extras.eye_style) problems.push(`${eye} lacks eye_radius/eye_style`);
        }
      }
      if (m[1] !== 'D' && !sockets.some((s) => s.name === 'socket_top')) problems.push('missing socket_top');
    }
    failures += problems.length;
    console.log(`  ${rootNode.name.padEnd(12)} tris ${String(tris).padStart(6)}  draws ${draws}  skinned ${skinned}  bones ${boneNames.length}  ` +
      `sockets ${sockets.length}  attrs ${[...attrs].sort().join(',')}` + (problems.length ? `\n    FAIL ${problems.join('; ')}` : ''));
  }
  console.log(`  total tris ${total}`);
}
console.log(failures ? `\nglb-check: ${failures} problem(s)` : '\nglb-check: OK');
process.exit(failures ? 1 : 0);
