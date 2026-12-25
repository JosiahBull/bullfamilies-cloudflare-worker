import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workerName = 'bullfamilies-cloudflare-worker';
const commit =
  process.env.GITHUB_SHA ??
  execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();

// Wrangler writes a JSON record for each operation.
// Only promote the version uploaded by this run, even during concurrent releases.
function uploadedVersion(path: string): string {
  const lines = readFileSync(path, 'utf8').trim().split('\n');

  for (const line of lines) {
    const record = JSON.parse(line);
    if (record.type !== 'version-upload' || record.worker_name !== workerName) continue;

    const id = record.version_id;
    if (typeof id === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) {
      return id;
    }
  }

  throw new Error(`Missing version ID for ${workerName}`);
}

// The versions commands leave the existing routes and preview settings in place.
function wrangler(...args: string[]): void {
  execFileSync('wrangler', ['versions', ...args], { stdio: 'inherit' });
}

const directory = mkdtempSync(join(tmpdir(), `${workerName}-`));

try {
  const output = join(directory, 'release.jsonl');
  process.env.WRANGLER_OUTPUT_FILE_PATH = output;

  wrangler('upload', '--message', commit);
  const version = uploadedVersion(output);

  wrangler('deploy', version + '@100%', '--message', commit, '--yes');
} finally {
  rmSync(directory, { recursive: true, force: true });
}
