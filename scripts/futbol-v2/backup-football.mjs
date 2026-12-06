import { execFileSync } from 'node:child_process';
import { mkdir, readFile, copyFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
const target = path.join(root, '.local/futbol-v2/backups', new Date().toISOString().replace(/[:.]/g, '-'));
const paths = execFileSync('git', ['ls-files', '-z', 'src', 'api', 'scripts', 'package.json', 'package-lock.json', 'vite.config.ts', 'vercel.json', 'index.html'], { cwd: root }).toString().split('\0').filter(Boolean);
const manifest = [];
for (const name of paths) {
  const source = path.join(root, name), destination = path.join(target, name);
  await mkdir(path.dirname(destination), { recursive: true }); await copyFile(source, destination);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const sha256 = hash(await readFile(source));
  if (hash(await readFile(destination)) !== sha256) throw new Error('Backup mismatch');
  manifest.push({ path: name, sha256 });
}
await writeFile(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ backup: target, files: manifest.length }));
