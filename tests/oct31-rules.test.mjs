// RN Collins rules (RN, Oct 31, 2026): no content relies on anyone else, no permission
// requests, no interviews or releases, and RN's legal name appears in no text file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const kitFiles = ['', 'new-york/', 'milan/', 'paris/', 'shanghai/', 'copenhagen/', 'tokyo/']
  .flatMap(prefix => [1, 2, 3, 4, 5, 6, 7].flatMap(day => [`${prefix}kits/day-${day}.json`, `${prefix}kits/day-${day}.md`]));

test('every kit asks no one for permission, interviews or releases', () => {
  assert.equal(kitFiles.length, 98);
  for (const rel of kitFiles) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.doesNotMatch(text, /Permission to reproduce additional|mustConfirm|item-level (reuse )?clearance|Named interviews|interviews and releases|permissions for additional/i, rel);
    if (rel.endsWith('.json')) {
      const kit = JSON.parse(text);
      if (kit.permissionPacket) assert.equal(kit.permissionPacket.request, 'none', rel);
      for (const gate of kit.humanGates || []) assert.doesNotMatch(gate, /interview|release|permission/i, rel);
      for (const gate of kit.humanOnly || []) assert.doesNotMatch(gate, /interview|release|permission/i, rel);
      if (kit.interviewTargets) assert.equal(kit.interviewTargets.length, 0, rel);
    }
  }
});

test('no text file carries the full legal name', () => {
  const name = ['Rayven', 'Nikkita'].join('-');
  const skip = new Set(['node_modules', 'dist', '.git']);
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => skip.has(d.name) ? [] : d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);
  const hits = walk(root).filter(f => /\.(html|json|md|mjs|svg|txt|csv|xml|yml)$/.test(f)).filter(f => fs.readFileSync(f, 'utf8').includes(name));
  assert.deepEqual(hits.map(f => path.relative(root, f)), []);
});
