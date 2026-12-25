import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const old = '11111111-1111-1111-1111-111111111111';
const next = '22222222-2222-2222-2222-222222222222';
const other = '33333333-3333-3333-3333-333333333333';

// Exercise the production entry point with an isolated PATH. Even if the
// Wrangler stub is missing, it cannot fall through to the installed CLI.
function release(scenario: string) {
  const dir = mkdtempSync(join(tmpdir(), 'release-test-'));
  try {
    copyFileSync('scripts/deploy.ts', join(dir, 'deploy.ts'));
    writeFileSync(join(dir, 'active'), old);
    writeFileSync(join(dir, 'deployments'), '');
    writeFileSync(join(dir, 'scenario'), scenario);
    writeFileSync(
      join(dir, 'smoke.ts'),
      `
      import {readFileSync,writeFileSync} from 'node:fs';
      if (process.env.CLOUDFLARE_API_TOKEN) throw new Error('Token leaked');
      const scenario = readFileSync('scenario','utf8');
      if (scenario === 'intervened') writeFileSync('active', '${other}');
      if (scenario !== 'success') process.exit(1);
    `,
    );
    copyFileSync('test/fixtures/wrangler.sh', join(dir, 'wrangler'));

    const result = spawnSync(process.execPath, ['deploy.ts'], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: dir,
        GITHUB_SHA: 'test-commit',
        CLOUDFLARE_API_TOKEN: 'test',
        NEXT: next,
        OTHER: other,
        SCENARIO: scenario,
      },
    });
    return {
      ...result,
      deployments: readFileSync(join(dir, 'deployments'), 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a successful release publishes exactly the uploaded version without leaking credentials', () => {
  const result = release('success');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.deployments, [next]);
});

for (const scenario of [
  'wrong-worker',
  'malformed',
  'missing',
  'ambiguous',
  'split',
  'during-upload',
  'upload-error',
]) {
  test('never promote an unsafe upload: ' + scenario, () => {
    const result = release(scenario);
    assert.notEqual(result.status, 0);
    assert.deepEqual(result.deployments, []);
  });
}

test('a failed smoke test restores the previous active version and fails the release', () => {
  const result = release('failed');
  assert.notEqual(result.status, 0);
  assert.deepEqual(result.deployments, [next, old]);
  assert.match(result.stderr, /Restored Worker version/);
});

test('rollback leaves a newer deployment alone', () => {
  const result = release('intervened');
  assert.notEqual(result.status, 0);
  assert.deepEqual(result.deployments, [next]);
  assert.match(result.stderr, /Skipping rollback/);
});

test('a failed rollback verification stays visible', () => {
  const result = release('rollback-ignored');
  assert.notEqual(result.status, 0);
  assert.deepEqual(result.deployments, [next, old]);
  assert.match(result.stderr, /Could not confirm rollback/);
});
