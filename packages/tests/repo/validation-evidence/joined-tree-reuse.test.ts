import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ALWAYS_RUN_LANES, LANES } from '../../../../scripts/lane-selection/lanes-by-changed-path.ts';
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

/** The evidence of a run names the lanes it ran. Here a tooling test changed, so only the lanes that always run did. */
describe('reuse of a run that ran only some lanes', () => {
    const toolingTest = 'packages/tests/repo/rule.test.ts';
    const lanes = ALWAYS_RUN_LANES;

    it.each([
        {
            how: 'a merge that keeps none of it',
            revert: (root: string) => runGit(root, ['merge', '--quiet', '-s', 'ours', '--no-edit', 'main'])
        },
        {
            how: 'a revert after the merge',
            revert: (root: string) => {
                runGit(root, ['merge', '--quiet', '--no-edit', 'main']);
                runGit(root, ['revert', '--no-edit', '-m', '1', 'HEAD']);
            }
        }
    ])('runs the broad gate when the pull request undoes what main changed by $how', ({ revert }) => {
        const pullRequest = createPullRequestOf({ [toolingTest]: 'export {};\n' });
        commitOnMain(pullRequest.root, { [sharedCode]: lines('first', 'changed on main') });
        revert(pullRequest.root);

        expect(select(pullRequest, readHead(pullRequest.root), { lanes }))
            .toMatchObject({ reuse: false, reason: 'validation-evidence-lacks-selected-lanes' });
    });

    it('runs the broad gate when the table now asks for a lane that the run left out', () => {
        const pullRequest = createPullRequestOf({ 'apps/grumpy-town/src/main.tsx': 'export {};\n' });
        commitOnMain(pullRequest.root, { 'docs/guide.md': 'the row now names the lane\n' });
        const candidate = mergeMain(pullRequest, {});

        expect(select(pullRequest, candidate, { lanes: [...ALWAYS_RUN_LANES, 'grumpy-town'] }))
            .toMatchObject({ reuse: false, reason: 'validation-evidence-lacks-selected-lanes' });
        expect(select(pullRequest, candidate, { lanes: [...ALWAYS_RUN_LANES, 'grumpy-town', 'unit'] })).toMatchObject({ reuse: true });
    });

    it('runs the broad gate when main took the whole pull request and the candidate undoes what main changed', () => {
        const pullRequest = createPullRequestOf({ [toolingTest]: 'export {};\n' });
        runGit(pullRequest.root, ['switch', '--quiet', 'main']);
        runGit(pullRequest.root, ['merge', '--quiet', '--ff-only', 'feature']);
        commit(pullRequest.root, { [sharedCode]: lines('first', 'changed on main') });
        runGit(pullRequest.root, ['switch', '--quiet', 'feature']);
        runGit(pullRequest.root, ['merge', '--quiet', '--no-ff', '--no-edit', 'main']);
        const candidate = commit(pullRequest.root, { [sharedCode]: lines('first', 'last') });

        expect(select(pullRequest, candidate, { lanes }))
            .toMatchObject({ reuse: false, reason: 'validation-evidence-lacks-selected-lanes' });
    });

    it('counts the run when main was merged and the same lanes can change', () => {
        const pullRequest = createPullRequestOf({ [toolingTest]: 'export {};\n' });
        commitOnMain(pullRequest.root, { [sharedCode]: lines('first', 'changed on main') });
        runGit(pullRequest.root, ['merge', '--quiet', '--no-edit', 'main']);

        expect(select(pullRequest, readHead(pullRequest.root), { lanes })).toMatchObject({ reuse: true });
    });

    it('counts the run when main took a part of the pull request, so fewer lanes can change', () => {
        const pullRequest = createPullRequestOf({ [toolingTest]: 'export {};\n', [sharedCode]: lines('new', 'last') });
        commitOnMain(pullRequest.root, { [sharedCode]: lines('new', 'last') });
        runGit(pullRequest.root, ['merge', '--quiet', '--no-edit', 'main']);

        expect(select(pullRequest, readHead(pullRequest.root))).toMatchObject({ reuse: true });
    });
});

interface PullRequestFixture {
    readonly root: string;
    readonly greenHead: string;
}

interface SelectionCircumstances {
    /** The lanes the green run ran; every lane when it says nothing. */
    readonly lanes?: readonly string[];
    readonly mainRef?: string;
    readonly now?: string;
    readonly conclusion?: string;
}

function createPullRequest(): PullRequestFixture {
    const pullRequest = createPullRequestOf({
        'docs/list.md': 'ours\n',
        [code]: 'export const value = 2;\n',
        [contractDocument]: lines('changed by the pull request', 'last'),
        [sharedCode]: lines('changed by the pull request', 'last'),
        'assets/3d/example/asset.json': lines('changed by the pull request', 'last')
    });
    commitOnMain(pullRequest.root, { 'docs/list.md': 'theirs\n', [sharedCode]: lines('first', 'changed on main') });
    return pullRequest;
}

/** A repository whose branch `feature` changed the given files and passed the gate. */
function createPullRequestOf(files: Readonly<Record<string, string>>): PullRequestFixture {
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
    return { root, greenHead: commit(root, files) };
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
            lanes: circumstances.lanes ?? LANES,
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
    return readHead(root);
}

function readHead(root: string): string {
    return runGit(root, ['rev-parse', 'HEAD']).trim();
}

function runGit(root: string, args: readonly string[]): string {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}
