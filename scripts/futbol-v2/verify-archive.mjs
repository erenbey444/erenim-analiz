import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const directory = process.argv[2];
if (!directory) throw new Error('Archive directory required');
const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
const root = fileURLToPath(new URL('../../', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
for (const source of manifest.sources) {
  const bytes = await readFile(path.join(directory, 'backup', source.name));
  assert.equal(hash(bytes), source.sha256); assert.equal(bytes.length, source.bytes);
  assert.equal(hash(await readFile(path.join(root, 'public/resources', source.name))), source.sha256);
}
const files = {};
for (const [name, metadata] of Object.entries(manifest.outputs)) {
  const bytes = await readFile(path.join(directory, name)); assert.equal(hash(bytes), metadata.sha256);
  const text = gunzipSync(bytes).toString('utf8').trim();
  files[name] = text ? text.split('\n').map(line => JSON.parse(line)) : [];
}
const core = files['core-results.jsonl.gz'], excluded = files['excluded-rows.jsonl.gz'];
assert.equal(core.length, manifest.acceptedRows); assert.equal(excluded.length, manifest.quarantinedRows);
assert.equal(core.length + excluded.length, manifest.inputRows);
const allRows = [...core, ...excluded].map(r => r.sourceRow);
assert.equal(new Set(allRows).size, manifest.inputRows);
const allowed = ['sourceRow', 'date', 'league', 'home', 'away', 'homeGoals', 'awayGoals', 'outcome'].sort();
let previous = '';
for (const r of core) {
  assert.deepEqual(Object.keys(r).sort(), allowed);
  assert.ok(r.sourceRow >= 2 && r.sourceRow <= manifest.inputRows + 1);
  assert.ok(r.date >= previous && r.date < manifest.asOfDate); previous = r.date;
  assert.equal(r.outcome, r.homeGoals > r.awayGoals ? '1' : r.homeGoals < r.awayGoals ? '2' : 'X');
}
for (const r of excluded) {
  assert.ok(r.sourceRow >= 2 && r.sourceRow <= manifest.inputRows + 1);
  assert.ok(r.reasons.length); assert.ok(Array.isArray(r.raw));
}
assert.equal(files['reference-only-odds.jsonl.gz'].length, core.length);
assert.ok(files['reference-only-odds.jsonl.gz'].every(r => r.modelEligible === false));
console.log(JSON.stringify({ verified: true, backups: manifest.sources.length, core: core.length, excluded: excluded.length, reconciles: true }));
