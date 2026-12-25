import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';

import { eligible, safeChanges } from '../scripts/dependabot.ts';

const repo = 'JosiahBull/bullfamilies-cloudflare-worker';
const bot = { login: 'dependabot[bot]' };
const run = {
  event: 'pull_request',
  conclusion: 'success',
  actor: bot,
  head_branch: 'dependabot/npm_and_yarn/npm-123',
  head_sha: 'a'.repeat(40),
  head_repository: { full_name: repo },
};
const pr = {
  number: 1,
  user: bot,
  state: 'open',
  draft: false,
  base: { ref: 'main', sha: 'b'.repeat(40) },
  head: { ref: run.head_branch, sha: run.head_sha, repo: run.head_repository },
};

test('only the green Dependabot revision in the original repository is eligible', () => {
  assert(eligible(repo, run, pr));

  for (const change of [
    { event: 'push' },
    { conclusion: 'failure' },
    { conclusion: 'cancelled' },
    { conclusion: 'skipped' },
    { actor: { login: 'someone' } },
    { head_repository: { full_name: 'fork/repo' } },
    { head_sha: 'stale' },
  ]) {
    assert(!eligible(repo, { ...run, ...change }, pr));
  }

  for (const change of [
    { user: { login: 'someone' } },
    { draft: true },
    { state: 'closed' },
    { base: { ...pr.base, ref: 'other' } },
    { head: { ...pr.head, repo: { full_name: 'fork/repo' } } },
    { head: { ...pr.head, ref: 'dependabot/other' } },
  ]) {
    assert(!eligible(repo, run, { ...pr, ...change }));
  }
});

const manifest = { filename: 'package.json', status: 'modified', changes: 2 };
const lock = { ...manifest, filename: 'package-lock.json' };
const sha = 'c'.repeat(40);
const previous = '-      - uses: actions/checkout@' + 'b'.repeat(40) + ' # v7.0.0';
const replacement = '+      - uses: actions/checkout@' + sha + ' # v7.1.0';
const workflow = {
  ...manifest,
  filename: '.github/workflows/check.yml',
  patch: previous + '\n' + replacement,
};

test('npm updates can change the manifests, never arbitrary source files', () => {
  assert(safeChanges([manifest, lock], () => assert.fail()));
  assert(safeChanges([lock], () => assert.fail()));
  for (const files of [
    [],
    [lock, workflow],
    [{ ...lock, status: 'removed' }],
    [lock, { ...lock, filename: 'scripts/deploy.ts' }],
  ]) {
    assert(!safeChanges(files, () => sha));
  }
});

test('only same-major Actions updates pinned to a verified release can auto-merge', () => {
  for (const tag of ['v7.0.1', 'v7.1.0']) {
    const update = { ...workflow, patch: workflow.patch.replace('v7.1.0', tag) };
    assert(
      safeChanges([update], (action, version) => {
        assert.equal(action, 'actions/checkout');
        assert.equal(version, tag);
        return sha;
      }),
    );
  }

  assert(!safeChanges([workflow], () => 'wrong-sha'));
  for (const patch of [
    undefined,
    previous,
    workflow.patch.replace('v7.1.0', 'v8.0.0'),
    workflow.patch.replace(sha, 'v7'),
    previous + '\n' + replacement.replace('checkout', 'setup-node'),
    workflow.patch + '\n+        run: unexpected',
  ]) {
    assert(!safeChanges([{ ...workflow, patch }], () => sha));
  }
});

test('the installed Node types match the runtime selected for CI', () => {
  const major = readFileSync('.nvmrc', 'utf8').trim();
  const types = JSON.parse(readFileSync('node_modules/@types/node/package.json', 'utf8'));
  assert.equal(types.version.split('.')[0], major);
});

test('the merge job needs the read-only policy result and enforces the tested SHA', () => {
  const { jobs } = parse(readFileSync('.github/workflows/dependabot.yml', 'utf8'));
  assert.equal(jobs.policy.permissions.contents, 'read');
  assert.equal(jobs.policy.steps[0].with.ref, '${{ github.sha }}');
  assert.equal(jobs.merge.needs, 'policy');
  assert.equal(jobs.merge.if, "needs.policy.outputs.number != ''");
  assert.equal(jobs.merge.env.SHA, '${{ github.event.workflow_run.head_sha }}');
  assert.equal(jobs.merge.env.PR, '${{ needs.policy.outputs.number }}');
  assert(jobs.merge.steps.every((step: { uses?: string }) => !step.uses));
  assert.match(jobs.merge.steps[0].run, /-f sha="\$SHA"/);
  assert.match(jobs.merge.steps[1].run, /gh workflow run check.yml .*--ref main/);
});
