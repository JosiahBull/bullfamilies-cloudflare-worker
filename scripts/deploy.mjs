// Release only code on the existing Worker. Routes and preview settings stay untouched.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const wrangler = (...args) => execFileSync('wrangler', ['versions', ...args], { stdio: 'inherit' });
const sha = process.env.GITHUB_SHA || execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
const dir = mkdtempSync(join(tmpdir(), 'oak-connect-'));
try {
  const output = join(dir, 'release.jsonl');
  process.env.WRANGLER_OUTPUT_FILE_PATH = output;
  wrangler('upload', '--message', sha);
  const records = readFileSync(output, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const upload = records.find(r => r.type === 'version-upload' && r.worker_name === 'oak-connect');
  if (!/^[a-f0-9-]{36}$/i.test(upload?.version_id)) throw new Error('Missing Oak Connect version ID');
  wrangler('deploy', upload.version_id + '@100%', '--message', sha, '--yes');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
