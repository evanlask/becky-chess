// Remove everything that's installed or generated. All of it is git-ignored and comes back with npm ci and the build.
//   npm run clean   node_modules/ (npm ci reinstalls it), dist/, _site/, test logs and screenshots, trailer renders,
//                   Blender previews, Python caches and .DS_Store files
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['node_modules', 'dist', '_site', '.e2e-logs', '.shots', 'trailer/out', 'art/previews'];
const removed = [];

function rm(p) {
  fs.rmSync(p, { recursive: true, force: true });
  removed.push(path.relative(root, p));
}

for (const d of DIRS) {
  const p = path.join(root, d);
  if (fs.existsSync(p)) rm(p);
}

// caches and OS litter anywhere in the tree
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === '.git') continue;
      if (e.name === '__pycache__') rm(p);
      else walk(p);
    } else if (e.name === '.DS_Store' || e.name.endsWith('.pyc')) rm(p);
  }
})(root);

console.log(removed.length ? `clean: removed ${removed.length}: ${removed.join(', ')}` : 'clean: nothing to remove');
