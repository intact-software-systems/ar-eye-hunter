import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createValidationEvidence } from '../../../../scripts/validation-evidence/validation-evidence-record.mjs';
import { selectReusableValidationEvidence } from '../../../../scripts/validation-evidence/validation-evidence-selection.mjs';

const repository = 'intact-software-systems/ar-eye-hunter';
const workflowPath = '.github/workflows/branch-release-gate.yml';
const code = 'apps/example/main.ts';
const sharedCode = 'packages/example/shared.ts';
const contractDocument = 'docs/repo-code-style-exceptions.md';
const lines = (first: string, last: string) => `${first}\n${'line\n'.repeat(8)}${last}\n`;
const fixtureRoots: string[] = [];

afterEach(() => {
    for (const fixtureRoot of fixtureRoots.splice(0)) {
        rmSync(fixtureRoot, { recursive: true, force: true });
    }
});

/** The pull request changed the first line of the shared file and passed; `main` then changed the last one. */
describe('reuse after main was merged into the pull request', () => {
    it('counts the earlier run when the only conflict was in a document', () => {
        const pullRequest = createPullRequest();
        const candidate = mergeMain(pullRequest, { 'docs/list.md': 'ours and theirs\n' });

        expect(select(pullRequest, candidate)).toMatchObject({ reuse: true, reason: 'reusable-validation-evidence-after-main-merge' });
    });

    it('counts it across two merges of main and a document commit after them', () => {
        const pullRequest = createPullRequest();
        mergeMain(pullRequest, { 'docs/list.md': 'ours and theirs\n' });
        commitOnMain(pullRequest.root, { 'apps/example/later.ts': 'export const later = 1;\n' });
        mergeMain(pullRequest, {});
        const candidate = commit(pullRequest.root, { 'docs/guide.md': 'clarified\n' });

        expect(select(pullRequest, candidate)).toMatchObject({ reuse: true });
    });

    it('runs the broad gate when a code line was edited by hand in the merge commit', () => {
        const pullRequest = createPullRequest();
        const candidate = mergeMain(pullRequest, { 'docs/list.md': 'both\n', [code]: 'export const value = 3;\n' });

        expect(select(pullRequest, candidate)).toMatchObject({ reuse: false, reason: 'build-tree-digest-mismatch' });
    });

    it('runs the broad gate when code changed in a commit after the merge', () => {
        const pullRequest = createPullRequest();
        mergeMain(pullRequest, { 'docs/list.md': 'both\n' });
        const candidate = commit(pullRequest.root, { [code]: 'export const value = 3;\n' });

        expect(select(pullRequest, candidate)).toMatchObject({ reuse: false, reason: 'build-tree-digest-mismatch' });
    });

    it.each([
        ['code', sharedCode],
        ['an asset', 'assets/3d/example/asset.json'],
        ['a build-affecting document', contractDocument]
    ])('runs the broad gate after a conflict in %s', (_name, conflicted) => {
        const pullRequest = createPullRequest();
        commitOnMain(pullRequest.root, { [conflicted]: lines('changed on main', 'also on main') });
        const candidate = mergeMain(pullRequest, { 'docs/list.md': 'both\n', [conflicted]: lines('resolved', 'by hand') });

        expect(select(pullRequest, candidate)).toMatchObject({ reuse: false, reason: 'main-merge-conflicts-in-build-affecting-files' });
    });

    it('runs the broad gate even when a conflict in code is committed with its markers', () => {
        const pullRequest = createPullRequest();
        commitOnMain(pullRequest.root, { [sharedCode]: lines('changed on main', 'also on main') });
        const candidate = mergeMain(pullRequest, {});

        expect(select(pullRequest, candidate)).toMatchObject({ reuse: false, reason: 'main-merge-conflicts-in-build-affecting-files' });
    });

    it('runs the broad gate when the merged commit is not on main', () => {
        const pullRequest = createPullRequest();
        runGit(pullRequest.root, ['switch', '--quiet', '-c', 'elsewhere', 'main']);
        commit(pullRequest.root, { 'apps/example/elsewhere.ts': 'export const elsewhere = 1;\n' });
        const candidate = mergeInto(pullRequest, 'elsewhere', { 'docs/list.md': 'both\n' });

        expect(select(pullRequest, candidate)).toMatchObject({ reuse: false, reason: 'build-tree-digest-mismatch' });
    });

    it('runs the broad gate when main changed the installed dependencies', () => {
        const pullRequest = createPullRequest();
        commitOnMain(pullRequest.root, { 'package-lock.json': '{"lockfileVersion":3,"changed":true}\n' });
        const candidate = mergeMain(pullRequest, { 'docs/list.md': 'both\n' });

        expect(select(pullRequest, candidate)).toMatchObject({ reuse: false, reason: 'main-merge-changes-dependencies' });
    });

    it('runs the broad gate when main changed only the declared Node version', () => {
        const pullRequest = createPullRequest();
        commitOnMain(pullRequest.root, { '.nvmrc': '27\n' });
        const candidate = mergeMain(pullRequest, { 'docs/list.md': 'both\n' });

        expect(select(pullRequest, candidate)).toMatchObject({ reuse: false, reason: 'main-merge-changes-dependencies' });
    });

    it('runs the broad gate when main is not known in the checkout', () => {
        const pullRequest = createPullRequest();
        const candidate = mergeMain(pullRequest, { 'docs/list.md': 'both\n' });

        expect(select(pullRequest, candidate, { mainRef: 'refs/remotes/origin/absent' }))
            .toMatchObject({ reuse: false, reason: 'main-merge-not-computable' });
    });

    it.each([
        ['an expired run', { now: '2026-08-21T10:01:00.000Z' }, 'expired-validation-evidence'],
        ['a failed run', { conclusion: 'failure' }, 'untrusted-workflow-run']
    ])('does not count %s', (_name, circumstances, reason) => {
        const pullRequest = createPullRequest();
        const candidate = mergeMain(pullRequest, { 'docs/list.md': 'both\n' });

        expect(select(pullRequest, candidate, circumstances)).toMatchObject({ reuse: false, reason });
    });
});

interface PullRequestFixture {
    readonly root: string;
    readonly greenHead: string;
}

interface SelectionCircumstances {
    readonly mainRef?: string;
    readonly now?: string;
    readonly conclusion?: string;
}

function createPullRequest(): PullRequestFixture {
    const root = mkdtempSync(path.join(tmpdir(), 'joined-tree-reuse-'));
    fixtureRoots.push(root);
    runGit(root, ['init', '--initial-branch=main', '--quiet']);
    runGit(root, ['config', 'user.name', 'Fixture']);
    runGit(root, ['config', 'user.email', 'fixture@example.invalid']);
    commit(root, {
        'package-lock.json': '{"lockfileVersion":3}\n',
        'docs/list.md': 'base\n',
        [code]: 'export const value = 1;\n',
        [contractDocument]: lines('first', 'last'),
        [sharedCode]: lines('first', 'last'),
        'assets/3d/example/asset.json': lines('first', 'last')
    });
    runGit(root, ['switch', '--quiet', '-c', 'feature']);
    const greenHead = commit(root, {
        'docs/list.md': 'ours\n',
        [code]: 'export const value = 2;\n',
        [contractDocument]: lines('changed by the pull request', 'last'),
        [sharedCode]: lines('changed by the pull request', 'last'),
        'assets/3d/example/asset.json': lines('changed by the pull request', 'last')
    });
    commitOnMain(root, { 'docs/list.md': 'theirs\n', [sharedCode]: lines('first', 'changed on main') });
    return { root, greenHead };
}

function commitOnMain(root: string, files: Readonly<Record<string, string>>): void {
    runGit(root, ['switch', '--quiet', 'main']);
    commit(root, files);
    runGit(root, ['switch', '--quiet', 'feature']);
}

function mergeMain(pullRequest: PullRequestFixture, resolvedFiles: Readonly<Record<string, string>>): string {
    return mergeInto(pullRequest, 'main', resolvedFiles);
}

/** Merges as a person does: Git joins what it can, the given files are written over it, and all of it is committed. */
function mergeInto({ root }: PullRequestFixture, source: string, resolvedFiles: Readonly<Record<string, string>>): string {
    runGit(root, ['switch', '--quiet', 'feature']);
    try {
        runGit(root, ['merge', '--quiet', '--no-commit', '--no-ff', source]);
    }
    catch {
        // A conflict ends `git merge` with 1 and leaves the merge open, as this fixture wants it.
    }
    return commit(root, resolvedFiles);
}

function select({ root, greenHead }: PullRequestFixture, head: string, circumstances: SelectionCircumstances = {}) {
    const evidence = createValidationEvidence({
        repoRoot: root,
        context: {
            repository,
            pullRequestNumber: 222,
            workflowPath,
            runId: 4123,
            runAttempt: 1,
            head: greenHead,
            completedAt: '2026-08-13T09:08:00.000Z'
        }
    });
    return selectReusableValidationEvidence({
        repoRoot: root,
        candidate: {
            repository,
            pullRequestNumber: 222,
            workflowPath,
            branch: 'feature',
            baseBranch: 'main',
            head,
            currentRunId: 5000
        },
        mainRef: circumstances.mainRef ?? 'main',
        runs: [{
            id: 4123,
            run_attempt: 1,
            head_sha: greenHead,
            head_branch: 'feature',
            path: workflowPath,
            event: 'pull_request',
            status: 'completed',
            conclusion: circumstances.conclusion ?? 'success',
            created_at: '2026-08-13T09:00:00.000Z',
            updated_at: '2026-08-13T09:10:00.000Z',
            repository: { full_name: repository },
            pull_requests: [{ number: 222, base: { ref: 'main' }, head: { ref: 'feature' } }]
        }],
        readArtifact: () => `${JSON.stringify(evidence)}\n`,
        now: circumstances.now ?? '2026-08-13T10:00:00.000Z'
    });
}

function commit(root: string, files: Readonly<Record<string, string>>): string {
    for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), text);
    }
    runGit(root, ['add', '--all']);
    runGit(root, ['commit', '--quiet', '-m', 'change']);
    return runGit(root, ['rev-parse', 'HEAD']).trim();
}

function runGit(root: string, args: readonly string[]): string {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}
