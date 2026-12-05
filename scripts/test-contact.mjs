import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

const outdir = mkdtempSync(path.join(tmpdir(), 'contact-tests-'));
await esbuild.build({
  absWorkingDir: root,
  entryPoints: ['src/lib/contactGuard.test.ts', 'api/contactHandler.test.ts'],
  outdir,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
});

const result = spawnSync(
  process.execPath,
  ['--test', path.join(outdir, 'src/lib/contactGuard.test.js'), path.join(outdir, 'api/contactHandler.test.js')],
  { stdio: 'inherit' },
);
process.exit(result.status ?? 1);
