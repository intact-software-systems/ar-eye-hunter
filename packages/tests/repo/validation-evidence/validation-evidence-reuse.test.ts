import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { LANES } from '../../../../scripts/lane-selection/lanes-by-changed-path.ts';
import { createValidationEvidence } from '../../../../scripts/validation-evidence/validation-evidence-record.mjs';
import { selectReusableValidationEvidence, selectValidationEvidence } from '../../../../scripts/validation-evidence/validation-evidence-selection.mjs';

const repository = 'intact-software-systems/ar-eye-hunter';
const workflowPath = '.github/workflows/branch-release-gate.yml';
const fixtureRoots: string[] = [];

afterEach(() => {
    for (const fixtureRoot of fixtureRoots.splice(0)) {
        rmSync(fixtureRoot, { recursive: true, force: true });
    }
});

describe('same-PR validation reuse', () => {
    it('selects rtc-observation before reuse and keeps broad and reuse modes explicit', () => {
        const observationFixture = createFixture();
        const observationId = '20260827T031500Z-eaf526518c70-e2-browser-gh123456789-a2';
        const archivePath = `performance-observations/rtc-b05/2026/08/27/${observationId}.zip`;
        const observationHead = commit(observationFixture.root, 'observation', {
            [archivePath]: 'zip-bytes',
            'performance-observations/rtc-b05/index.jsonl': `${
                JSON.stringify({
                    archive: { path: archivePath }
                })
            }\n`
        });
        expect(selectMode(observationFixture, observationHead)).toMatchObject({
            mode: 'rtc-observation',
            reuse: false,
            reason: 'rtc-observation-only'
        });

        const reuseFixture = createFixture();
        const reuseHead = commit(reuseFixture.root, 'docs', { 'docs/guide.md': 'clarified\n' });
        expect(selectMode(reuseFixture, reuseHead)).toMatchObject({
            mode: 'reuse',
            reuse: true,
            reason: 'reusable-validation-evidence'
        });

        const broadFixture = createFixture();
        const broadHead = commit(broadFixture.root, 'code', {
            'apps/example/main.ts': 'export const value = 2;\n'
        });
        expect(selectMode(broadFixture, broadHead)).toMatchObject({
            mode: 'broad',
            reuse: false,
            reason: 'build-tree-digest-mismatch'
        });
    });

    it('reuses a successful run from the same PR when only non-build content changed', () => {
        const fixture = createFixture();
        const candidateHead = commit(fixture.root, 'docs', { 'docs/guide.md': 'clarified\n' });

        const result = select(fixture, candidateHead);

        expect(result).toMatchObject({
            reuse: true,
            reason: 'reusable-validation-evidence',
            evidence: fixture.evidence
        });
    });

    it('counts a run from before the list of build-affecting files changed', () => {
        const fixture = createFixture({ evidence: { buildTreeDigest: 'a'.repeat(64) } });
        const docsHead = commit(fixture.root, 'docs', { 'docs/guide.md': 'clarified\n' });
        const codeHead = commit(fixture.root, 'code', { 'apps/example/main.ts': 'export const value = 2;\n' });

        expect(select(fixture, docsHead)).toMatchObject({ reuse: true, reason: 'reusable-validation-evidence' });
        expect(select(fixture, codeHead)).toMatchObject({ reuse: false, reason: 'build-tree-digest-mismatch' });
    });

    it('reruns broad validation when build-affecting content changed', () => {
        const fixture = createFixture();
        const candidateHead = commit(fixture.root, 'code', {
            'apps/example/main.ts': 'export const value = 2;\n'
        });

        expect(select(fixture, candidateHead)).toMatchObject({
            reuse: false,
            reason: 'build-tree-digest-mismatch'
        });
    });

    it.each([
        ['an observation archive deletion', (fixture: ReturnType<typeof createFixture>) => {
            const existingArchive = 'performance-observations/rtc-b05/2026/08/26/20260826T031500Z-' +
                'eaf526518c70-e2-browser-gh123456788-a1.zip';
            const base = commit(fixture.root, 'existing observation', {
                [existingArchive]: 'zip-bytes',
                'performance-observations/rtc-b05/index.jsonl': `${
                    JSON.stringify({
                        archive: { path: existingArchive }
                    })
                }\n`
            });
            runGit(fixture.root, ['rm', existingArchive]);
            runGit(fixture.root, ['commit', '--quiet', '-m', 'delete observation']);
            return { base, head: runGit(fixture.root, ['rev-parse', 'HEAD']).trim() };
        }],
        ['a mixed observation and product change', (fixture: ReturnType<typeof createFixture>) => {
            const base = fixture.evidenceHead;
            const observationId = '20260827T031500Z-eaf526518c70-e2-browser-gh123456789-a2';
            const archivePath = `performance-observations/rtc-b05/2026/08/27/${observationId}.zip`;
            const head = commit(fixture.root, 'mixed observation', {
                [archivePath]: 'zip-bytes',
                'performance-observations/rtc-b05/index.jsonl': `${
                    JSON.stringify({
                        archive: { path: archivePath }
                    })
                }\n`,
                'apps/example/main.ts': 'export const value = 2;\n'
            });
            return { base, head };
        }]
    ])('fails closed for %s', (_name, change) => {
        const fixture = createFixture();
        const candidate = change(fixture);

        expect(selectModeFromBase(fixture, candidate.base, candidate.head)).toMatchObject({
            mode: 'invalid-rtc-observation',
            reuse: false
        });
    });

    it.each([
        ['another PR', { candidate: { pullRequestNumber: 223 } }, 'untrusted-workflow-run'],
        [
            'ambiguous PR association',
            { run: { pull_requests: [pullRequest(222), pullRequest(223)] } },
            'untrusted-workflow-run'
        ],
        ['another base', { candidate: { baseBranch: 'release' } }, 'untrusted-workflow-run'],
        [
            'another repository',
            { run: { repository: { full_name: 'other/repo' } } },
            'untrusted-workflow-run'
        ],
        ['failed run', { run: { conclusion: 'failure' } }, 'untrusted-workflow-run'],
        [
            'mismatched artifact PR',
            { evidence: { pullRequestNumber: 223 } },
            'untrusted-validation-evidence-identity'
        ],
        ['malformed artifact', { artifact: '{not json}\n' }, 'malformed-validation-evidence'],
        [
            'an artifact of the version that names no lanes',
            { evidence: { schemaVersion: 'validation-evidence-v2', lanes: undefined } },
            'malformed-validation-evidence'
        ],
        ['an artifact without lanes', { evidence: { lanes: undefined } }, 'malformed-validation-evidence'],
        ['an artifact with an empty lane list', { evidence: { lanes: [] } }, 'malformed-validation-evidence'],
        ['an artifact whose lanes are one text', { evidence: { lanes: 'unit' } }, 'malformed-validation-evidence'],
        ['an artifact with a lane that is no name', { evidence: { lanes: ['unit', 1] } }, 'malformed-validation-evidence'],
        ['expired artifact', { now: '2026-08-21T10:01:00.000Z' }, 'expired-validation-evidence']
    ])('does not reuse evidence from %s', (_name, mutation, reason) => {
        const fixture = createFixture(mutation as Mutation);
        const candidateHead = commit(fixture.root, 'docs', { 'docs/guide.md': 'clarified\n' });

        expect(select(fixture, candidateHead, mutation as Mutation)).toMatchObject({
            reuse: false,
            reason
        });
    });
});

interface Mutation {
    readonly artifact?: string;
    readonly candidate?: Readonly<{ pullRequestNumber?: number; baseBranch?: string; }>;
    readonly evidence?: Readonly<
        { pullRequestNumber?: number; buildTreeDigest?: string; schemaVersion?: string; lanes?: string | readonly (string | number)[]; }
    >;
    readonly now?: string;
    readonly run?: Readonly<{
        conclusion?: string;
        repository?: Readonly<{ full_name: string; }>;
        pull_requests?: readonly ReturnType<typeof pullRequest>[];
    }>;
}

function createFixture(mutation: Mutation = {}) {
    const root = mkdtempSync(path.join(tmpdir(), 'validation-evidence-pr-'));
    fixtureRoots.push(root);
    runGit(root, ['init', '--initial-branch=feature', '--quiet']);
    runGit(root, ['config', 'user.name', 'Validation Evidence Test']);
    runGit(root, ['config', 'user.email', 'validation-evidence@example.invalid']);
    const evidenceHead = commit(root, 'base', {
        'package.json': '{"name":"fixture"}\n',
        'apps/example/main.ts': 'export const value = 1;\n'
    });
    const evidence = {
        ...createValidationEvidence({
            repoRoot: root,
            context: {
                repository,
                pullRequestNumber: 222,
                workflowPath,
                runId: 4123,
                runAttempt: 2,
                head: evidenceHead,
                lanes: LANES,
                completedAt: '2026-08-13T09:08:00.000Z'
            }
        }),
        ...mutation.evidence
    };
    const run = {
        id: 4123,
        run_attempt: 2,
        head_sha: evidenceHead,
        head_branch: 'feature',
        path: workflowPath,
        event: 'pull_request',
        status: 'completed',
        conclusion: 'success',
        created_at: '2026-08-13T09:00:00.000Z',
        updated_at: '2026-08-13T09:10:00.000Z',
        repository: { full_name: repository },
        pull_requests: [pullRequest(222)],
        ...mutation.run
    };
    return { root, evidence, evidenceHead, run, artifact: mutation.artifact };
}

function select(
    fixture: ReturnType<typeof createFixture>,
    candidateHead: string,
    mutation: Mutation = {}
) {
    return selectReusableValidationEvidence({
        repoRoot: fixture.root,
        candidate: {
            repository,
            pullRequestNumber: 222,
            workflowPath,
            branch: 'feature',
            baseBranch: 'main',
            head: candidateHead,
            currentRunId: 5000,
            ...mutation.candidate
        },
        // The fixture has no commit of main that the pull request lacks.
        mainRef: fixture.evidenceHead,
        runs: [fixture.run],
        readArtifact: () => fixture.artifact ?? `${JSON.stringify(fixture.evidence)}\n`,
        now: mutation.now ?? '2026-08-13T10:00:00.000Z'
    });
}

function selectMode(fixture: ReturnType<typeof createFixture>, candidateHead: string) {
    return selectModeFromBase(fixture, fixture.evidenceHead, candidateHead);
}

function selectModeFromBase(
    fixture: ReturnType<typeof createFixture>,
    base: string,
    candidateHead: string
) {
    return selectValidationEvidence({
        repoRoot: fixture.root,
        candidate: {
            repository,
            pullRequestNumber: 222,
            workflowPath,
            branch: 'feature',
            baseBranch: 'main',
            base,
            head: candidateHead,
            currentRunId: 5000
        },
        // The fixture has no commit of main that the pull request lacks.
        mainRef: fixture.evidenceHead,
        runs: [fixture.run],
        readArtifact: () => `${JSON.stringify(fixture.evidence)}\n`,
        now: '2026-08-13T10:00:00.000Z'
    });
}

function pullRequest(number: number) {
    return { number, base: { ref: 'main' }, head: { ref: 'feature' } };
}

function commit(root: string, message: string, files: Readonly<Record<string, string>>): string {
    for (const [repositoryPath, source] of Object.entries(files)) {
        const filePath = path.join(root, repositoryPath);
        mkdirSync(path.dirname(filePath), { recursive: true });
        writeFileSync(filePath, source);
    }
    runGit(root, ['add', '.']);
    runGit(root, ['commit', '--quiet', '-m', message]);
    return runGit(root, ['rev-parse', 'HEAD']).trim();
}

function runGit(root: string, arguments_: readonly string[]): string {
    return execFileSync('git', arguments_, { cwd: root, encoding: 'utf8' });
}
