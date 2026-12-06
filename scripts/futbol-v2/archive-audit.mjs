import { readFile, writeFile, mkdir, copyFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import XLSX from 'xlsx';
import { POLICY_VERSION, partitionArchive, evaluateHistory } from './archive-quality.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const asOfDate = process.argv[2];
if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate ?? '') || Number.isNaN(Date.parse(asOfDate)) || new Date(asOfDate).toISOString().slice(0, 10) !== asOfDate)
  throw new Error('Explicit valid as-of date required: node scripts/futbol-v2/archive-audit.mjs YYYY-MM-DD');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const names = ['sahadan_5_yil_mac_sonuclari_oranlari.xlsx', 'history-compact-v4.json', 'history-compact.json'];
const sources = [];
for (const name of names) {
  const source = path.join(root, 'public/resources', name), bytes = await readFile(source);
  sources.push({ name, source, bytes, sha256: sha(bytes) });
}
const compactRows = JSON.parse(sources.find(s => s.name === 'history-compact-v4.json').bytes.toString('utf8'));
const input = sources.find(s => s.name.endsWith('.xlsx'));
console.log('Reading original XLSX; compact JSON is a comparison only.');
const workbook = XLSX.read(input.bytes, { type: 'buffer' });
if (workbook.SheetNames.length !== 1) throw new Error('Multiple sheets require an explicit selection policy');
const cells = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, raw: true, defval: null, blankrows: true });
const headers = cells[0];
const required = ['Tarih', 'Lig', 'Ev Sahibi', 'Deplasman', 'Skor', 'Sonuç', 'MS1', 'MSX', 'MS2'];
for (const name of required) if (!headers.includes(name)) throw new Error(`Missing source column: ${name}`);
const rows = cells.slice(1).map(r => [...required.map(h => r[headers.indexOf(h)]), null, null]);
console.log(`Source rows: ${rows.length}; compact rows: ${compactRows.length}`);
const output = path.join(root, '.local/futbol-v2/archive', `${input.sha256.slice(0, 16)}-${asOfDate}-v${POLICY_VERSION}`);
try { await access(output); throw new Error(`Output already exists; refusing to overwrite: ${output}`); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
// Local datasets and backups must never become public assets or accidental commits.
const exclude = path.join(root, '.git/info/exclude');
const existing = await readFile(exclude, 'utf8');
if (!existing.split(/\r?\n/).includes('/.local/')) await writeFile(exclude, `${existing}\n/.local/\n`);
await mkdir(path.join(output, 'backup'), { recursive: true });
for (const source of sources) {
  const target = path.join(output, 'backup', source.name);
  await copyFile(source.source, target);
  if (sha(await readFile(target)) !== source.sha256) throw new Error('Backup checksum mismatch');
}
const { accepted, quarantined } = partitionArchive(rows, asOfDate);
const records = accepted.map(r => r.record);
console.log(`Partitioned: ${accepted.length} candidates, ${quarantined.length} held out. Running chronological benchmark.`);
const reasonCounts = {}, years = {}, leagueCounts = {}, corrections = [];
for (const r of quarantined) for (const reason of r.reasons) reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
for (const r of accepted) {
  years[r.record.date.slice(0, 4)] = (years[r.record.date.slice(0, 4)] ?? 0) + 1;
  leagueCounts[r.record.league] = (leagueCounts[r.record.league] ?? 0) + 1;
  if (r.labelMismatch) corrections.push({ sourceRow: r.sourceRow, original: r.raw[5], derivedFromScore: r.record.outcome });
}
const benchmark = evaluateHistory(records);
const validation = Object.entries(benchmark).filter(([key]) => key.startsWith('validation_2025/')).sort((a, b) => a[1].logLoss - b[1].logLoss);
const summary = {
  policyVersion: POLICY_VERSION, asOfDate, inputRows: rows.length, acceptedRows: accepted.length,
  compactRows: compactRows.length, additionalSourceRows: rows.length - compactRows.length,
  sourceSheet: workbook.SheetNames[0], sourceRowConvention: '1-based Excel row; header at row 1',
  quarantinedRows: quarantined.length, reconciles: accepted.length + quarantined.length === rows.length,
  reasonCounts, outcomeLabelsRecomputed: corrections.length,
  earliest: records[0]?.date, latest: records.at(-1)?.date, years, leagueCount: Object.keys(leagueCounts).length,
  leaguesWithFewerThan100Rows: Object.values(leagueCounts).filter(n => n < 100).length,
  missing25Odds: rows.filter(r => r[9] == null && r[10] == null).length,
  invalidOrMissing1x2OddsRows: accepted.filter(r => r.odds.some(v => v === null)).length,
  benchmark, selectedOn2025Only: validation[0]?.[0].split('/')[1] ?? null,
  use: {
    core: 'Offline research candidates: dates, league/team labels, full-time goals and score-derived labels. No external truth verification.',
    odds: 'Reference only: captured-at time, bookmaker and pre-match/live status are unknown; not model features or value-bet evidence.',
    liveRadar: 'Not eligible: no timestamped live events, xG, shots, pressure, cards or lineups.',
    identity: 'No provider match/team/league IDs; conservative namespaced text identity. Verify against a provider before production use.',
    timing: 'Only strictly earlier dates used; no same-day training. Form is last 20 available archive matches, not necessarily last 20 actual fixtures.',
    benchmark: 'Walk-forward outcome research; fixed Poisson baselines, no deployed model or calibrated live probabilities. 2025 selects; 2026 is holdout.',
    unknown: 'Final-whistle status, 90-minute vs extra-time result semantics, completeness, provenance rights and timezone not verified.',
  },
};
const outputs = {};
async function emit(name, value) {
  const bytes = gzipSync(Buffer.from(value), { level: 9 });
  await writeFile(path.join(output, name), bytes, { flag: 'wx' });
  outputs[name] = { sha256: sha(bytes), bytes: bytes.length };
}
await emit('core-results.jsonl.gz', records.map(r => JSON.stringify(r)).join('\n') + '\n');
await emit('excluded-rows.jsonl.gz', quarantined.map(r => JSON.stringify({ sourceRow: r.sourceRow, reasons: r.reasons, raw: r.raw })).join('\n') + (quarantined.length ? '\n' : ''));
await emit('reference-only-odds.jsonl.gz', accepted.map(r => JSON.stringify({ sourceRow: r.sourceRow, rawFields: { result: r.raw[5], ms1: r.raw[6], msx: r.raw[7], ms2: r.raw[8], under25: r.raw[9], over25: r.raw[10] }, modelEligible: false, reason: 'unknown_capture_time_and_market_provenance' })).join('\n') + '\n');
await writeFile(path.join(output, 'quality-report.json'), JSON.stringify({ ...summary, leagueCounts, labelCorrections: corrections }, null, 2), { flag: 'wx' });
await writeFile(path.join(output, 'manifest.json'), JSON.stringify({ ...summary, sources: sources.map(({ name, sha256, bytes }) => ({ name, sha256, bytes: bytes.length })), outputs }, null, 2), { flag: 'wx' });
for (const source of sources) if (sha(await readFile(source.source)) !== source.sha256) throw new Error('Source changed during audit');
console.log(JSON.stringify({ output, ...summary }, null, 2));
