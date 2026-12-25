import assert from 'node:assert/strict';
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

function versionId(value: unknown): string {
  assert(
    typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value),
    'Invalid Worker version ID',
  );
  return value;
}

// A single version ID cannot restore a traffic split. Stop before publishing
// if someone has started a gradual rollout outside this workflow.
function currentVersion(): string {
  const output = execFileSync(
    'wrangler',
    ['deployments', 'status', '--json', '--name', workerName],
    {
      encoding: 'utf8',
    },
  );
  const { versions } = JSON.parse(output);
  assert(
    Array.isArray(versions) && versions.length === 1 && versions[0]?.percentage === 100,
    'Expected one active Worker version at 100%',
  );
  return versionId(versions[0].version_id);
}

function upload(): string {
  const directory = mkdtempSync(join(tmpdir(), workerName + '-'));
  const output = join(directory, 'release.jsonl');

  try {
    execFileSync('wrangler', ['versions', 'upload', '--message', commit], {
      stdio: 'inherit',
      env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: output },
    });

    // Match the structured output for this upload. A version list could
    // include other people's uploads or an older, never-deployed version.
    const records = readFileSync(output, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter(
        (record) => record.type === 'version-upload' && record.worker_name === workerName,
      );

    assert.equal(records.length, 1, 'Expected one upload for ' + workerName);
    return versionId(records[0].version_id);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function deploy(version: string, message: string): void {
  execFileSync(
    'wrangler',
    [
      'versions',
      'deploy',
      version + '@100%',
      '--name',
      workerName,
      '--message',
      message,
      '--yes',
    ],
    {
      stdio: 'inherit',
    },
  );
}

const previous = currentVersion();
const candidate = upload();
assert.notEqual(candidate, previous);
assert.equal(currentVersion(), previous, 'Deployment changed during upload');
deploy(candidate, commit);

try {
  // Keep the deployment credential out of the process that loads the Worker.
  execFileSync(process.execPath, [join(import.meta.dirname, 'smoke.ts')], {
    stdio: 'inherit',
    env: { PATH: process.env.PATH },
    timeout: 130_000,
  });
} catch (error) {
  // Do not replace a newer deployment if someone intervened during the check.
  assert.equal(currentVersion(), candidate, 'Active version changed. Skipping rollback.');
  deploy(previous, 'Rollback after failed smoke test for ' + commit);
  assert.equal(currentVersion(), previous, 'Could not confirm rollback');
  console.error('Restored Worker version ' + previous);

  // Keep the release red even if recovery succeeded.
  throw error;
}
