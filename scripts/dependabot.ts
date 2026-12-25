// Only run this file from the protected default branch. It reads GitHub
// metadata and immutable diffs, and never imports the proposed changes.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

interface Run {
  event: string;
  conclusion: string;
  head_repository: { full_name: string };
  actor: { login: string };
  head_branch: string;
  head_sha: string;
}

interface PullRequest {
  number: number;
  state: string;
  draft: boolean;
  user: { login: string };
  head: { ref: string; sha: string; repo: { full_name: string } };
  base: { ref: string; sha: string };
}

interface Change {
  filename: string;
  status: string;
  changes: number;
  patch?: string;
}

const bot = 'dependabot[bot]';

export function eligible(repo: string, run: Run, pr: PullRequest): boolean {
  return (
    run.event === 'pull_request' &&
    run.conclusion === 'success' &&
    run.actor.login === bot &&
    run.head_repository.full_name === repo &&
    run.head_branch.startsWith('dependabot/') &&
    pr.user.login === bot &&
    pr.state === 'open' &&
    !pr.draft &&
    pr.base.ref === 'main' &&
    pr.head.repo.full_name === repo &&
    pr.head.ref === run.head_branch &&
    pr.head.sha === run.head_sha
  );
}

// Only accept paired changes to existing pins. Missing or truncated patches,
// tag-only references, major bumps and other workflow edits need a reviewer.
function safePins(file: Change, resolveTag: (action: string, tag: string) => string): boolean {
  if (!file.patch || !/^\.github\/workflows\/[^/]+\.ya?ml$/.test(file.filename)) return false;

  const lines = file.patch.split('\n').filter((line) => /^[+-]/.test(line));
  if (lines.length !== file.changes || !lines.length || lines.length % 2 !== 0) return false;

  const pin = /^([+-])\s*- uses: (actions\/[\w-]+)@([a-f0-9]{40}) # (v(\d+)\.\d+\.\d+)$/;
  for (let index = 0; index < lines.length; index += 2) {
    const before = lines[index]!.match(pin);
    const after = lines[index + 1]!.match(pin);
    if (!before || !after || before[1] !== '-' || after[1] !== '+') return false;
    if (before[2] !== after[2] || before[5] !== after[5]) return false;

    // Verify the full SHA against the upstream release, not just the comment.
    if (resolveTag(after[2]!, after[4]!) !== after[3]) return false;
  }
  return true;
}

export function safeChanges(
  files: Change[],
  resolveTag: (action: string, tag: string) => string,
): boolean {
  // GitHub can truncate large comparisons. The two manifests and this repo's
  // workflows are the only files we expect Dependabot to change.
  if (!files.length || files.length >= 300 || files.some((file) => file.status !== 'modified'))
    return false;
  if (files.every((file) => ['package.json', 'package-lock.json'].includes(file.filename)))
    return true;
  return files.every((file) => safePins(file, resolveTag));
}

function api(path: string) {
  return JSON.parse(
    execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }),
  );
}

if (import.meta.main) {
  const repo = process.env.GITHUB_REPOSITORY!;
  const { workflow_run: run }: { workflow_run: Run } = JSON.parse(
    readFileSync(process.env.GITHUB_EVENT_PATH!, 'utf8'),
  );
  const head = encodeURIComponent(repo.split('/')[0] + ':' + run.head_branch);
  const pulls: PullRequest[] = api(
    'repos/' + repo + '/pulls?state=open&base=main&head=' + head,
  );
  const matches = pulls.filter((pr) => eligible(repo, run, pr));
  const pr = matches[0];

  if (matches.length === 1 && pr) {
    const diff = api('repos/' + repo + '/compare/' + pr.base.sha + '...' + run.head_sha);
    const allowed = safeChanges(
      diff.files,
      (action, tag) => api('repos/' + action + '/commits/' + tag).sha,
    );
    if (allowed) {
      appendFileSync(process.env.GITHUB_OUTPUT!, 'number=' + pr.number + '\n');
    } else {
      console.log('Leaving PR #' + pr.number + ' open for manual review.');
    }
  }
}
