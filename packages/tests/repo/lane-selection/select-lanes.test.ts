import { execFileSync, spawnSync } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { load } from 'js-yaml';
import {
    afterEach,
    describe,
    expect,
    it
} from 'vitest';

interface SelectionStep {
    readonly id?: string;
    readonly run?: string;
}

interface SelectionWorkflow {
    readonly jobs: Readonly<Record<string, Readonly<{ steps?: readonly SelectionStep[]; }>>>;
}

interface SelectionRun {
    readonly status: number | null;
    readonly stdout: string;
    /** The GITHUB_OUTPUT file's text, or `undefined` when the step wrote none. */
    readonly githubOutput: string | undefined;
}

interface PullRequestRevisions {
    readonly root: string;
    readonly baseSha: string;
    readonly headSha: string;
}

const repoRoot = path.resolve(__dirname, '../../../..');
const temporaryRoots: string[] = [];

afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
        rmSync(root, { recursive: true, force: true });
    }
});

describe('the lane selection step of the Branch Release Gate', () => {
    it('writes the lanes of the paths changed since main and says which paths asked for them', () => {
        const root = createRepository();
        const headSha = commitOnBranch(root, 'topic', { 'tests/playwright/grumpy-town/round.spec.ts': 'round\n' });

        const run = runSelectionStep({ root, baseSha: readMain(root), headSha });

        expect(run.status).toBe(0);
        expect(run.githubOutput).toBe(
            'lanes=["checks","unit-tooling","docs","grumpy-town"]\ngame_rooms=["grumpy-town"]\nrun_games=true\n'
        );
        expect(run.stdout).toBe(
            'SELECTED: checks, unit-tooling, docs, grumpy-town\ngrumpy-town: tests/playwright/grumpy-town/round.spec.ts\n'
        );
    });

    it('selects what a stacked pull request changes on main, because its run also counts once it is retargeted there', () => {
        const root = createRepository();
        const lowerSha = commitOnBranch(root, 'lower', { 'packages/shared/rule.ts': 'export {};\n' });
        const headSha = commitOnBranch(root, 'upper', { 'packages/tests/repo/rule.test.ts': 'export {};\n' });

        const run = runSelectionStep({ root, baseSha: lowerSha, headSha });

        expect(run.stdout).toContain('every lane: packages/shared/rule.ts');
        expect(run.githubOutput).toContain('"alm-full"');
        expect(run.githubOutput).toContain('run_games=true');
    });

    it('counts the old path of a renamed file', () => {
        const root = createRepository();
        runGit(root, ['checkout', '--quiet', '-b', 'topic']);
        mkdirSync(path.join(root, 'packages/tests/repo'), { recursive: true });
        runGit(root, ['mv', 'packages/shared/existing.ts', 'packages/tests/repo/existing.ts']);
        runGit(root, ['commit', '--quiet', '-m', 'move the file']);

        const run = runSelectionStep({ root, baseSha: readMain(root), headSha: readHead(root) });

        expect(run.stdout).toContain('every lane: packages/shared/existing.ts');
    });

    it('does not count a path that only main changed after the branch point', () => {
        const root = createRepository();
        const headSha = commitOnBranch(root, 'topic', { 'packages/tests/repo/rule.test.ts': 'export {};\n' });
        runGit(root, ['checkout', '--quiet', 'main']);
        commitFiles(root, { 'packages/shared/main-only.ts': 'export {};\n' });

        const run = runSelectionStep({ root, baseSha: readMain(root), headSha });

        expect(run.githubOutput).toBe('lanes=["checks","unit-tooling","docs"]\ngame_rooms=[]\nrun_games=false\n');
    });

    it.each([
        { label: 'a missing revision', toHead: () => '0'.repeat(40) },
        { label: 'no merge base', toHead: readUnrelatedHead }
    ])('fails and writes no selection for $label', ({ toHead }) => {
        const root = createRepository();

        const run = runSelectionStep({ root, baseSha: readMain(root), headSha: toHead(root) });

        expect(run.status).not.toBe(0);
        expect(run.githubOutput).toBeUndefined();
    });
});

/** Runs the workflow's own command for a pull request, in a repository whose `scripts` are the ones of this checkout. */
function runSelectionStep({ root, baseSha, headSha }: PullRequestRevisions): SelectionRun {
    const workflow = load(readFileSync(path.join(repoRoot, '.github/workflows/branch-release-gate.yml'), 'utf8')) as SelectionWorkflow;
    const step = workflow.jobs['lane-selection']?.steps?.find((candidate) => candidate.id === 'selection');
    const command = (step?.run ?? '')
        .replaceAll('${{ github.event.pull_request.base.sha }}', baseSha)
        .replaceAll('${{ github.event.pull_request.head.sha }}', headSha);
    expect(command).toMatch(/^node scripts\//u);
    expect(command).not.toContain('${{');

    runGit(root, ['update-ref', 'refs/remotes/origin/main', 'refs/heads/main']);
    symlinkSync(path.join(repoRoot, 'scripts'), path.join(root, 'scripts'));
    const githubOutputPath = path.join(createTemporaryRoot('lane-selection-output-'), 'github-output');
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', command], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, GITHUB_OUTPUT: githubOutputPath }
    });
    return {
        status: result.status,
        stdout: result.stdout,
        githubOutput: existsSync(githubOutputPath) ? readFileSync(githubOutputPath, 'utf8') : undefined
    };
}

/** A repository on `main` with one shared-package file, committed. */
function createRepository(): string {
    const root = createTemporaryRoot('lane-selection-repository-');
    runGit(root, ['init', '--quiet', '--initial-branch', 'main']);
    runGit(root, ['config', 'user.email', 'test@example.com']);
    runGit(root, ['config', 'user.name', 'Test User']);
    commitFiles(root, { 'packages/shared/existing.ts': 'export const existing = true;\n' });
    return root;
}

/** Commits the files on a new branch from the current commit and returns that branch's head. */
function commitOnBranch(root: string, branch: string, files: Readonly<Record<string, string>>): string {
    runGit(root, ['checkout', '--quiet', '-b', branch]);
    commitFiles(root, files);
    return readHead(root);
}

function commitFiles(root: string, files: Readonly<Record<string, string>>): void {
    for (const [relativePath, contents] of Object.entries(files)) {
        const filePath = path.join(root, relativePath);
        mkdirSync(path.dirname(filePath), { recursive: true });
        writeFileSync(filePath, contents);
    }
    runGit(root, ['add', '.']);
    runGit(root, ['commit', '--quiet', '-m', 'commit files']);
}

function readUnrelatedHead(root: string): string {
    runGit(root, ['checkout', '--quiet', '--orphan', 'unrelated']);
    commitFiles(root, { 'unrelated.ts': 'export {};\n' });
    return readHead(root);
}

function readMain(root: string): string {
    return runGit(root, ['rev-parse', 'main']).trim();
}

function readHead(root: string): string {
    return runGit(root, ['rev-parse', 'HEAD']).trim();
}

function createTemporaryRoot(prefix: string): string {
    const root = mkdtempSync(path.join(tmpdir(), prefix));
    temporaryRoots.push(root);
    return root;
}

function runGit(root: string, args: readonly string[]): string {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}
