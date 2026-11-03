// RN Collins rules (RN, Oct 31, 2026), applied after every generator so a rebuild cannot undo them.
// - No content relies on anyone else: no permission requests, interviews, releases or community callouts.
// - Images are openly licensed with the licence linked, public domain, RN's own or code-drawn.
// - RN's legal name appears in no text file; the byline is RN Collins.
// The script is idempotent: running it twice changes nothing the second time.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const CITY_DIRS = ['', 'new-york/', 'milan/', 'paris/', 'shanghai/', 'copenhagen/', 'tokyo/'];
const LEGAL = ['Rayven', 'Nikkita Collins'].join('-');

const RIGHTS = "Linked, not reproduced. Images are openly licensed with the licence linked, public domain, RN's own or code-drawn. No news-agency or stock photos and no AI imagery. Nothing here waits on anyone's permission (RN, Oct 31, 2026).";
const ONLY = ['RN owner-final approval', 'recording/performance (RN)', 'studio fact check against the linked sources'];
const PACKET = {
  request: 'none',
  policy: "No permission requests (RN, Oct 31, 2026). Only openly licensed, public domain, RN's own or code-drawn media is reproduced; everything else is linked, not reproduced.",
  fallback: 'Exact link only'
};
const CALLOUT = 'None. This piece asks no one for material; it uses public sources only (RN, Oct 31, 2026).';
const DROP = /interview|releases|permission/i;
const STAGES = `## Production stages

Every written asset is finished. What remains is RN's own work; nothing waits on anyone else (RN, Oct 31, 2026):

- [ ] RN release approval
- [ ] Recording and performance (RN)
- [ ] Studio fact check against the linked sources

No interviews, releases or permission requests. Images are openly licensed with the licence linked, public domain, RN's own or code-drawn; anything else is linked, not reproduced.
`;
const PHRASES = [
  ['Recording, interviews, specialist review, permissions for additional rights-held media and RN owner-final approval remain explicit human production gates.',
    "Recording, a studio fact check against the linked sources and RN's final approval remain. Nothing waits on anyone else."],
  ['evidence-backed production package; interviews and unresolved future reporting remain open', 'evidence-backed production package; unresolved future reporting and owner-final approval remain open'],
  ['recording, interviews, specialist review and owner-final approval remain open', 'recording, a studio fact check and owner-final approval remain open'],
  ['recording, named interviews and owner-final approval remain open', 'recording and owner-final approval remain open'],
  ['recording, interviews and owner-final approval remain open', 'recording and owner-final approval remain open'],
  [LEGAL, 'RN Collins']
];

const replacePhrases = text => PHRASES.reduce((t, [a, b]) => t.split(a).join(b), text);
const lowerFirst = s => s ? s[0].toLowerCase() + s.slice(1) : s;
let changed = 0;
const write = (file, before, after) => { if (after !== before) { fs.writeFileSync(file, after); changed++; } };

function fixKit(k) {
  if (k.rights) k.rights = RIGHTS;
  if (Array.isArray(k.humanGates)) {
    const out = [];
    for (let g of k.humanGates) {
      if (DROP.test(g)) continue;
      if (/^(story-specific )?specialist/i.test(g)) g = 'studio fact check against the linked sources';
      if (!out.includes(g)) out.push(g);
    }
    k.humanGates = out;
  }
  if ('humanOnly' in k) k.humanOnly = ONLY;
  if ('permissionPacket' in k) k.permissionPacket = PACKET;
  if ('interviewTargets' in k) k.interviewTargets = [];
  if ('communityCallout' in k) k.communityCallout = CALLOUT;
  if ('objectAndRightsBrief' in k) k.objectAndRightsBrief = `Day ${k.day} plate: an openly licensed or public domain object with its licence linked, or a labeled code-drawn diagram of ${lowerFirst(k.technology || 'the system')}. Nothing is requested from anyone.`;
  if (Array.isArray(k.releaseGates)) k.releaseGates = k.releaseGates.filter(g => !DROP.test(g));
  return k;
}

// 1. Kits: structured fields, then the closing section of each markdown kit.
for (const dir of CITY_DIRS) for (let day = 1; day <= 7; day++) {
  const json = path.join(root, `${dir}kits/day-${day}.json`);
  if (fs.existsSync(json)) {
    const before = fs.readFileSync(json, 'utf8');
    write(json, before, replacePhrases(JSON.stringify(fixKit(JSON.parse(before)), null, 2)));
  }
  const md = path.join(root, `${dir}kits/day-${day}.md`);
  if (fs.existsSync(md)) {
    const before = fs.readFileSync(md, 'utf8');
    let after = before;
    for (const heading of ['## Human production stages', '## Human-only gates']) {
      const i = after.indexOf(heading);
      if (i >= 0) after = after.slice(0, i) + STAGES;
    }
    write(md, before, replacePhrases(after));
  }
}

// 2. Every other text file: the shared phrases and the byline.
const SKIP = new Set(['node_modules', 'dist', '.git']);
const TEXT = /\.(html|json|md|mjs|svg|txt|csv|xml|yml)$/;
const self = path.join(root, 'scripts', 'apply-oct31-rules.mjs');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => SKIP.has(d.name) ? [] : d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);
for (const file of walk(root)) {
  if (!TEXT.test(file) || file === self) continue;
  const before = fs.readFileSync(file, 'utf8');
  // Scripts keep the old phrases as search keys, so only the byline changes there.
  write(file, before, file.endsWith('.mjs') ? before.split(LEGAL).join('RN Collins') : replacePhrases(before));
}

console.log(`Oct 31 rules applied: ${changed} files changed.`);
