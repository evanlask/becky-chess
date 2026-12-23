// CI (GitHub Actions) installs with `npm ci`, which can only reach the public npm registry.
// A local install through a private mirror writes the mirror's host into package-lock.json;
// this catches that before it gets committed. Fix: point the "resolved" URLs back at
// https://registry.npmjs.org/ (same tarballs, same integrity hashes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('package-lock.json resolves every package from the public npm registry', () => {
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const bad = Object.entries(lock.packages || {})
    .filter(([, p]) => p.resolved && !p.resolved.startsWith('https://registry.npmjs.org/'))
    .map(([name, p]) => `${name || '(root)'} -> ${p.resolved}`);
  assert.deepEqual(bad, [], `private registry URLs in package-lock.json:\n${bad.join('\n')}`);
});
